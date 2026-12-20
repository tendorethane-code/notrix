package com.baca.app

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest

/**
 * Writing PDFs where losing bytes would lose the user's work. Plain java.io (no Android classes), so the JVM
 * tests in src/test drive it with providers that drop, refuse or corrupt bytes (GPT G41-G43).
 *
 * The rule: a write only counts once the destination is read back and holds exactly the bytes that were sent.
 * "No exception" is not proof: a provider can return normally after a short or wrong write.
 */
object SafeIo {
    /** A document NoTrix writes through a provider (a content URI in the app, a fake one in tests). */
    interface Target {
        /** A fresh stream over the current content, or null when it cannot be read back. */
        fun read(): InputStream?
        /** A stream that replaces the whole content ("wt"). */
        fun write(): OutputStream
        /** Length the provider reports, or -1 when it does not say. */
        fun size(): Long
    }

    enum class Check { SAME, DIFFERENT, UNREADABLE }

    /** Not enough free space for the backup. [shortBy] = bytes missing, or -1 when the original's size is unknown. */
    class NoRoom(val shortBy: Long) : IOException("not enough free space")

    /** Space left free beside a copy of [size] bytes: 16 MB, or 5 % of the copy for big files (Gemini M22). */
    fun reserve(size: Long): Long = maxOf(16L shl 20, size / 20)

    /** Sends [src] to [t]; throws unless every byte went out and the stream closed cleanly. */
    fun write(t: Target, src: File): Long {
        var n = 0L
        t.write().use { o ->
            src.inputStream().use { input ->
                val buf = ByteArray(256 * 1024)
                while (true) {
                    val r = input.read(buf)
                    if (r < 0) break
                    o.write(buf, 0, r)
                    n += r
                }
            }
            o.flush()
            (o as? FileOutputStream)?.fd?.sync()
        }
        if (n != src.length()) throw IOException("sent $n of ${src.length()} bytes")
        return n
    }

    /** Does [t] now hold exactly the bytes of [src]? Compared by length and SHA-256, read back from the provider. */
    fun check(t: Target, src: File): Check {
        val reported = t.size()
        if (reported >= 0 && reported != src.length()) return Check.DIFFERENT
        val input = try { t.read() } catch (_: Exception) { null } ?: return Check.UNREADABLE
        val (n, sha) = try { input.use { digest(it) } } catch (_: Exception) { return Check.UNREADABLE }
        val (m, want) = src.inputStream().use { digest(it) }
        return if (n == m && sha.contentEquals(want)) Check.SAME else Check.DIFFERENT
    }

    /**
     * [write] then [check]. A destination that cannot be read back fails when [mustVerify] (the old content is at
     * stake); otherwise the byte count alone is accepted.
     */
    fun writeChecked(t: Target, src: File, mustVerify: Boolean) {
        write(t, src)
        when (check(t, src)) {
            Check.SAME -> {}
            Check.DIFFERENT -> throw IOException("the destination does not hold what was written")
            Check.UNREADABLE -> if (mustVerify) throw IOException("the destination cannot be read back")
        }
    }

    /**
     * Replaces [t]'s content with [src], keeping the old content in [journal] until the new one is verified.
     * Order: backup (complete, synced) -> mark (holds [uri], the commit record) -> write + verify -> drop both.
     * A failed write is undone at once; if undoing fails, or the process dies, [recover] undoes it at next start.
     * [free] = usable bytes in [journal]'s filesystem.
     */
    fun overwrite(t: Target, src: File, journal: File, id: String, uri: String, free: () -> Long) {
        val bak = File(journal, "$id.bak")
        val mark = File(journal, "$id.writing")
        val expected = t.size()
        val avail = free()
        // Known size: the backup is that big. Unknown (GPT G43): the new PDF's size says nothing about the old one,
        // so copy at most what fits and refuse if the original turns out bigger.
        val cap = if (expected >= 0) {
            val want = expected + reserve(expected)
            if (avail < want) throw NoRoom(want - avail)
            expected
        } else {
            (avail - reserve(src.length())).also { if (it <= 0) throw NoRoom(-1) }
        }
        try {
            val n = t.read()?.use { input -> FileOutputStream(bak).use { out -> copyCapped(input, out, cap, expected < 0).also { out.fd.sync() } } }
                ?: throw IOException("cannot read the original")
            if (expected >= 0 && n != expected) throw IOException("backup has $n of $expected bytes")
        } catch (ex: Exception) {
            bak.delete()
            throw ex
        }
        writeAtomic(mark, uri)
        try {
            writeChecked(t, src, mustVerify = true)
        } catch (ex: Exception) {
            if (restore(t, bak)) { mark.delete(); bak.delete() } // else both stay for [recover]
            throw ex
        }
        mark.delete()
        bak.delete()
    }

    /** Puts [bak] back into [t]. The old bytes are written back even when they cannot be read back to check. */
    private fun restore(t: Target, bak: File): Boolean = try {
        writeChecked(t, bak, mustVerify = false)
        true
    } catch (_: Exception) {
        false
    }

    /**
     * Undoes overwrites that did not finish (marks left in [journal]). Returns how many were undone; a failed one
     * keeps its mark and backup for the next start. Backups without a mark belong to finished overwrites.
     */
    fun recover(journal: File, open: (String) -> Target): Int {
        var undone = 0
        for (mark in journal.listFiles { f -> f.name.endsWith(".writing") } ?: emptyArray()) {
            val bak = File(journal, mark.name.removeSuffix(".writing") + ".bak")
            val ok = !bak.exists() || try { restore(open(mark.readText()), bak) } catch (_: Exception) { false }
            if (ok) { mark.delete(); bak.delete(); undone++ }
        }
        journal.listFiles { f -> f.name.endsWith(".bak") && !File(journal, f.name.removeSuffix(".bak") + ".writing").exists() }
            ?.forEach { it.delete() }
        return undone
    }

    /** Copies at most [max] bytes; a longer stream throws ([NoRoom] when [roomBound], the cap being free space). */
    fun copyCapped(input: InputStream, out: OutputStream, max: Long, roomBound: Boolean = false): Long {
        val buf = ByteArray(256 * 1024)
        var n = 0L
        while (true) {
            val r = input.read(buf)
            if (r < 0) return n
            n += r
            if (n > max) throw if (roomBound) NoRoom(-1) else IOException("stream longer than $max bytes")
            out.write(buf, 0, r)
        }
    }

    private fun digest(input: InputStream): Pair<Long, ByteArray> {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(256 * 1024)
        var n = 0L
        while (true) {
            val r = input.read(buf)
            if (r < 0) break
            md.update(buf, 0, r)
            n += r
        }
        return n to md.digest()
    }
}
