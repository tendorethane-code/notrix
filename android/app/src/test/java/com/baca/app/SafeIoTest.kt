package com.baca.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.nio.file.Files

/**
 * Providers that misbehave the way GPT G41-G43 describe: short writes that return normally, writes that throw
 * half-way, restores that fail, close() that fails, documents of unknown size, a full phone, a process killed
 * mid-write. Pass = the old PDF is either still in place or recoverable from the journal, never silently lost.
 */
class SafeIoTest {
    private lateinit var dir: File
    private lateinit var journal: File
    private val old = ByteArray(300_000) { (it * 7 % 251).toByte() }
    private val new = ByteArray(200_000) { (it * 13 % 241).toByte() }
    private lateinit var src: File

    @Before fun setUp() {
        dir = Files.createTempDirectory("safeio").toFile()
        journal = File(dir, "journal").apply { mkdirs() }
        src = File(dir, "new.pdf").apply { writeBytes(new) }
    }

    /** In-memory document. [faults] decides, per write call (0, 1, ...), how that write misbehaves. */
    private class Doc(var data: ByteArray, val knownSize: Boolean = true, val readable: Boolean = true) : SafeIo.Target {
        var writes = 0
        var faults: (Int) -> Fault = { Fault.NONE }
        override fun read(): InputStream? = if (readable) ByteArrayInputStream(data) else null
        override fun size() = if (knownSize) data.size.toLong() else -1L
        override fun write(): OutputStream {
            val f = faults(writes++)
            data = ByteArray(0) // "wt" truncates at once
            return object : ByteArrayOutputStream() {
                override fun write(b: ByteArray, off: Int, len: Int) {
                    if (f == Fault.THROW_HALFWAY && size() + len > 100_000) throw IOException("disk full")
                    super.write(b, off, len)
                    data = toByteArray().let { if (f == Fault.DROP_TAIL) it.copyOf(maxOf(0, it.size - 1000)) else it }
                    if (f == Fault.CORRUPT) data = data.copyOf().also { if (it.isNotEmpty()) it[0] = (it[0] + 1).toByte() }
                }
                override fun close() { if (f == Fault.CLOSE_FAILS) throw IOException("close failed"); super.close() }
            }
        }
    }

    private enum class Fault { NONE, DROP_TAIL, THROW_HALFWAY, CORRUPT, CLOSE_FAILS }

    private fun overwrite(doc: Doc, free: Long = 1L shl 40) = SafeIo.overwrite(doc, src, journal, "d1", "content://x/d1") { free }
    private fun journalEmpty() = journal.listFiles()!!.isEmpty()

    @Test fun normalOverwriteReplacesAndCleansJournal() {
        val doc = Doc(old.copyOf())
        overwrite(doc)
        assertArrayEquals(new, doc.data)
        assertTrue(journalEmpty())
    }

    @Test fun eachBadFirstWriteIsUndoneAtOnce() {
        for (fault in listOf(Fault.DROP_TAIL, Fault.THROW_HALFWAY, Fault.CORRUPT, Fault.CLOSE_FAILS)) {
            journal.listFiles()!!.forEach { it.delete() }
            val doc = Doc(old.copyOf()).apply { faults = { if (it == 0) fault else Fault.NONE } }
            try { overwrite(doc); fail("$fault: overwrite must fail") } catch (_: IOException) {}
            assertArrayEquals("$fault: old content back", old, doc.data)
            assertTrue("$fault: journal cleaned after the undo", journalEmpty())
        }
    }

    @Test fun failedUndoKeepsJournalAndNextStartRestores() {
        val doc = Doc(old.copyOf()).apply { faults = { Fault.DROP_TAIL } } // the provider stays broken
        try { overwrite(doc); fail() } catch (_: IOException) {}
        assertTrue(File(journal, "d1.writing").exists())
        assertArrayEquals(old, File(journal, "d1.bak").readBytes())
        doc.faults = { Fault.NONE } // provider works again at the next start
        assertEquals(1, SafeIo.recover(journal) { uri -> assertEquals("content://x/d1", uri); doc })
        assertArrayEquals(old, doc.data)
        assertTrue(journalEmpty())
    }

    @Test fun killedMidWriteIsRestoredAtNextStart() {
        val doc = Doc(old.copyOf())
        File(journal, "d1.bak").writeBytes(old)
        writeAtomic(File(journal, "d1.writing"), "content://x/d1")
        doc.data = new.copyOf(5000) // half-written when the process died
        assertEquals(1, SafeIo.recover(journal) { doc })
        assertArrayEquals(old, doc.data)
        assertTrue(journalEmpty())
    }

    @Test fun recoveryThatFailsKeepsTheBackupForNextTime() {
        File(journal, "d1.bak").writeBytes(old)
        writeAtomic(File(journal, "d1.writing"), "content://x/d1")
        val doc = Doc(ByteArray(10)).apply { faults = { Fault.THROW_HALFWAY } }
        assertEquals(0, SafeIo.recover(journal) { doc })
        assertArrayEquals(old, File(journal, "d1.bak").readBytes())
        assertTrue(File(journal, "d1.writing").exists())
    }

    @Test fun unreadableDestinationIsNotTrustedForAnOverwrite() {
        val doc = Doc(old.copyOf(), readable = false)
        try { overwrite(doc); fail() } catch (_: IOException) {}
        // It cannot even be backed up, so nothing was touched.
        assertArrayEquals(old, doc.data)
        assertTrue(journalEmpty())
    }

    @Test fun knownSizeWithoutRoomIsRefusedUntouched() {
        val doc = Doc(old.copyOf())
        try { overwrite(doc, free = old.size + (1L shl 20)); fail() } catch (e: SafeIo.NoRoom) {
            assertTrue(e.shortBy > 0)
        }
        assertArrayEquals(old, doc.data)
        assertEquals(0, doc.writes)
        assertTrue(journalEmpty())
    }

    @Test fun unknownSizeBiggerThanFreeSpaceIsRefusedUntouched() {
        // GPT G43: a 3 MB original of unknown size and a 200 KB new PDF, with room for the new size but not the old one.
        val big = ByteArray(3_000_000) { it.toByte() }
        val doc = Doc(big.copyOf(), knownSize = false)
        val free = SafeIo.reserve(src.length()) + 1_000_000 // 1 MB beyond the reserve: the old 3 MB does not fit
        try { overwrite(doc, free); fail() } catch (e: SafeIo.NoRoom) { assertEquals(-1L, e.shortBy) }
        assertArrayEquals(big, doc.data)
        assertEquals(0, doc.writes)
        assertTrue("the partial backup is removed", journalEmpty())
    }

    @Test fun unknownSizeThatFitsStillOverwritesAndVerifies() {
        val doc = Doc(old.copyOf(), knownSize = false)
        overwrite(doc)
        assertArrayEquals(new, doc.data)
        assertTrue(journalEmpty())
    }

    @Test fun backupShorterThanReportedIsRefused() {
        val doc = object : SafeIo.Target by Doc(old.copyOf()) {
            override fun size() = old.size + 10L // provider claims more than it delivers
        }
        try { SafeIo.overwrite(doc, src, journal, "d1", "content://x/d1") { 1L shl 40 }; fail() } catch (_: IOException) {}
        assertTrue(journalEmpty())
    }

    @Test fun writeCheckedForANewCopy() {
        val ok = Doc(ByteArray(0))
        SafeIo.writeChecked(ok, src, mustVerify = false)
        assertArrayEquals(new, ok.data)
        val short = Doc(ByteArray(0)).apply { faults = { Fault.DROP_TAIL } }
        try { SafeIo.writeChecked(short, src, mustVerify = false); fail() } catch (_: IOException) {}
        val blind = Doc(ByteArray(0), readable = false)
        SafeIo.writeChecked(blind, src, mustVerify = false) // byte count accepted
        try { SafeIo.writeChecked(Doc(ByteArray(0), readable = false), src, mustVerify = true); fail() } catch (_: IOException) {}
        assertFalse(SafeIo.check(Doc(new.copyOf().also { it[5] = 0 }), src) == SafeIo.Check.SAME)
    }
}
