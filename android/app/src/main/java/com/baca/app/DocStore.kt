package com.baca.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * The list of PDFs Baca has opened ("Terakhir dibuka").
 *
 * Files opened with "Buka dengan" / "Bagikan" usually come with a permission that ends when the app closes,
 * so those are copied into the app's private storage in the background (capped, oldest copies dropped first).
 * Files picked with the in-app picker keep a persistable permission and are not copied.
 */
class DocStore(private val ctx: Context) {
    data class Entry(
        val id: String,
        val name: String,
        var size: Long,
        var uri: String,
        var opened: Long,
        var local: Boolean,
    )

    private val prefs = ctx.getSharedPreferences("docs", Context.MODE_PRIVATE)
    private val dir = File(ctx.filesDir, "docs").apply { mkdirs() }
    private val copier = Executors.newSingleThreadExecutor()
    private val entries = ArrayList<Entry>()
    private val journal = File(ctx.filesDir, "overwrite").apply { mkdirs() }

    init {
        load()
        copier.execute { recoverOverwrites() }
    }

    @Synchronized
    fun list(): List<Entry> = entries.sortedByDescending { it.opened }.map { it.copy() }

    @Synchronized
    fun get(id: String): Entry? = entries.firstOrNull { it.id == id }?.copy()

    @Synchronized
    fun touch(id: String) {
        // Called for every (range) request of a document: write at most every few seconds.
        val now = System.currentTimeMillis()
        entries.firstOrNull { it.id == id }?.let { if (now - it.opened > 5000) { it.opened = now; save() } }
    }

    @Synchronized
    fun remove(id: String) {
        val e = entries.firstOrNull { it.id == id } ?: return
        entries.remove(e)
        if (e.local) localFile(e.id).delete()
        releasePermission(e)
        save()
    }

    /** Registers a document coming from an intent or the picker. Returns null if it cannot be read at all. */
    fun register(uri: Uri, intentFlags: Int): Entry? {
        val ours = uri.authority == FilesProvider.AUTHORITY
        var persisted = false
        if (!ours && uri.scheme == "content" && intentFlags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION != 0) {
            // Read + write when the picker granted both (lets "Simpan" overwrite the file), else read only.
            val rw = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            persisted = listOf(rw, Intent.FLAG_GRANT_READ_URI_PERMISSION).any { f ->
                (intentFlags and f == f) && try {
                    ctx.contentResolver.takePersistableUriPermission(uri, f)
                    true
                } catch (e: SecurityException) {
                    false
                }
            }
        }
        val (name, size) = describe(uri) ?: return null
        val entry: Entry
        synchronized(this) {
            val same = entries.firstOrNull { it.name == name && it.size == size && size > 0 }
            if (same != null) {
                // Same file again (e.g. shared again from WhatsApp): keep one entry, refresh the source
                // unless we already hold a working local copy.
                if (!same.local) same.uri = uri.toString()
                same.opened = System.currentTimeMillis()
                entry = same
            } else {
                entry = Entry(newId(uri), name, size, uri.toString(), System.currentTimeMillis(), local = false)
                entries.add(entry)
            }
            trim()
            save()
        }
        if (!ours && !persisted && !entry.local) copyInBackground(entry.id, uri)
        return entry.copy()
    }

    fun localFile(id: String) = File(dir, "$id.pdf")

    /** Can "Timpa file ini" write to this document? Local copies always; others need a write grant. */
    fun canWrite(id: String): Boolean {
        val e = get(id) ?: return false
        if (e.local) return true
        val uri = Uri.parse(e.uri)
        if (uri.scheme != "content") return false
        return ctx.contentResolver.persistedUriPermissions.any { it.uri == uri && it.isWritePermission }
    }

    /** Replaces the document's bytes with [src] (the annotated PDF). Returns the updated entry or null. */
    /**
     * Replaces the document's bytes with [src]. A local copy is written next to it, synced, then renamed over it.
     * A file outside NoTrix (picked with a write grant) cannot be replaced atomically, so its old content is kept
     * in a journal first: if writing fails it is written back at once, and if NoTrix dies mid-write it is written
     * back at the next start ([recoverOverwrites]).
     */
    /** Bytes still missing when the last overwrite was refused for lack of free space, else 0. */
    @Volatile var lastShortBy = 0L

    // Overwriting needs room for one more copy (the backup or the temp file) before the original is touched
    // (Gemini M12): refuse up front instead of failing half-way on a full phone.
    private fun roomFor(where: File, need: Long): Boolean {
        val want = need + (8L shl 20)
        val free = where.usableSpace
        lastShortBy = if (free < want) want - free else 0L
        if (lastShortBy > 0) Log.w(TAG, "overwrite refused: ${lastShortBy shr 20} MB short")
        return lastShortBy == 0L
    }

    fun overwrite(id: String, src: File): Entry? {
        lastShortBy = 0L
        val e = get(id) ?: return null
        try {
            if (e.local) {
                if (!roomFor(dir, src.length())) return null
                val dst = localFile(id)
                val tmp = File(dir, "$id.new")
                copySynced(src, tmp)
                if (!tmp.renameTo(dst)) { tmp.delete(); return null }
            } else {
                if (!canWrite(id)) return null
                val uri = Uri.parse(e.uri)
                val bak = File(journal, "$id.bak")
                val mark = File(journal, "$id.writing")
                val expected = sizeOf(uri)
                if (!roomFor(journal, if (expected >= 0) expected else src.length())) return null
                // The backup must be complete and on disk before the original is touched (Gemini M12, GPT G32).
                try {
                    val n = ctx.contentResolver.openInputStream(uri)?.use { input -> bak.outputStream().use { out -> copyCapped(input, out, Long.MAX_VALUE).also { out.fd.sync() } } }
                        ?: return null
                    if (expected >= 0 && n != expected) throw java.io.IOException("backup has $n of $expected bytes")
                } catch (ex: Exception) {
                    bak.delete()
                    throw ex
                }
                writeAtomic(mark, e.uri) // the mark (holding the URI) is the commit record: durable before "wt"
                try {
                    writeTo(uri, src)
                } catch (ex: Exception) {
                    Log.w(TAG, "overwrite failed, writing the old content back: ${ex.javaClass.simpleName}")
                    try {
                        writeTo(uri, bak)
                        mark.delete()
                        bak.delete()
                    } catch (_: Exception) {
                        Log.w(TAG, "restore failed; will retry at next start")
                    }
                    return null
                }
                mark.delete()
                bak.delete()
            }
        } catch (ex: Exception) {
            Log.w(TAG, "overwrite failed: ${ex.javaClass.simpleName}")
            return null
        }
        synchronized(this) {
            val cur = entries.firstOrNull { it.id == id } ?: return null
            cur.size = src.length()
            cur.opened = System.currentTimeMillis()
            save()
            return cur.copy()
        }
    }

    /** An overwrite that NoTrix did not finish (killed mid-write): put the old content back. */
    private fun recoverOverwrites() {
        for (mark in journal.listFiles { f -> f.name.endsWith(".writing") } ?: emptyArray()) {
            val bak = File(journal, mark.name.removeSuffix(".writing") + ".bak")
            try {
                if (bak.exists()) writeTo(Uri.parse(mark.readText()), bak)
                Log.w(TAG, "unfinished overwrite undone")
                mark.delete()
                bak.delete()
            } catch (ex: Exception) {
                Log.w(TAG, "could not undo an unfinished overwrite: ${ex.javaClass.simpleName}")
            }
        }
        // A backup without a mark belongs to an overwrite that finished.
        journal.listFiles { f -> f.name.endsWith(".bak") && !File(journal, f.name.removeSuffix(".bak") + ".writing").exists() }?.forEach { it.delete() }
    }

    fun writeTo(uri: Uri, src: File) {
        val out = ctx.contentResolver.openOutputStream(uri, "wt") ?: throw java.io.IOException("no output stream")
        out.use { o ->
            src.inputStream().use { it.copyTo(o, 256 * 1024) }
            o.flush()
            (o as? java.io.FileOutputStream)?.fd?.sync()
        }
    }

    /** Length of a content URI's data, or -1 when the provider does not say. */
    fun sizeOf(uri: Uri): Long = try {
        ctx.contentResolver.openAssetFileDescriptor(uri, "r")?.use { a -> if (a.length >= 0) a.length else a.parcelFileDescriptor.statSize - a.startOffset } ?: -1L
    } catch (_: Exception) {
        -1L
    }

    /** True while an overwrite of [id] is unfinished: its entry and permission must survive until it is undone. */
    private fun journaled(id: String) = File(journal, "$id.writing").exists()

    /**
     * Keeps [src] as a new NoTrix copy named [name] (moved, not copied). Used when a saved PDF could not be written
     * where the user chose and the page that made it is gone: the marks then survive on the shelf.
     */
    fun adopt(src: File, name: String): Entry? {
        val id = newId(Uri.fromFile(src))
        val dst = localFile(id)
        if (!src.renameTo(dst)) {
            try { copySynced(src, dst); src.delete() } catch (_: Exception) { dst.delete(); return null }
        }
        synchronized(this) {
            val e = Entry(id, name, dst.length(), FilesProvider.uriFor(id).toString(), System.currentTimeMillis(), local = true)
            entries.add(e)
            trim()
            save()
            return e.copy()
        }
    }

    private fun copySynced(src: File, dst: File) {
        src.inputStream().use { input -> java.io.FileOutputStream(dst).use { out -> input.copyTo(out, 256 * 1024); out.fd.sync() } }
    }

    /** Copies at most [max] bytes; a longer stream throws (an endless or huge stream must not fill the disk). */
    private fun copyCapped(input: java.io.InputStream, out: java.io.OutputStream, max: Long): Long {
        val buf = ByteArray(256 * 1024)
        var n = 0L
        while (true) {
            val r = input.read(buf)
            if (r < 0) return n
            n += r
            if (n > max) throw java.io.IOException("stream longer than $max bytes")
            out.write(buf, 0, r)
        }
    }

    private fun describe(uri: Uri): Pair<String, Long>? {
        var name: String? = null
        var size = -1L
        try {
            if (uri.scheme == "file") {
                val f = File(uri.path ?: return null)
                if (!f.canRead()) return null
                return f.name to f.length()
            }
            ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val si = c.getColumnIndex(OpenableColumns.SIZE)
                    if (ni >= 0 && !c.isNull(ni)) name = c.getString(ni)
                    if (si >= 0 && !c.isNull(si)) size = c.getLong(si)
                }
            }
            // Make sure we can actually read it now (the permission might already be gone).
            ctx.contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
                if (size < 0) size = afd.length.takeIf { it >= 0 } ?: afd.parcelFileDescriptor.statSize
            } ?: return null
        } catch (e: Exception) {
            Log.w(TAG, "cannot read $uri: ${e.javaClass.simpleName}")
            return null
        }
        val n = (name ?: uri.lastPathSegment?.substringAfterLast('/') ?: "Dokumen.pdf").ifBlank { "Dokumen.pdf" }
        return n to size
    }

    private fun copyInBackground(id: String, uri: Uri) {
        copier.execute {
            val tmp = File(dir, "$id.part")
            try {
                ctx.contentResolver.openInputStream(uri)?.use { input -> tmp.outputStream().use { copyCapped(input, it, MAX_COPY_BYTES) } }
                    ?: return@execute
                val dst = localFile(id)
                if (!tmp.renameTo(dst)) return@execute
                synchronized(this) {
                    val e = entries.firstOrNull { it.id == id }
                    if (e == null) {
                        dst.delete()
                    } else {
                        e.uri = FilesProvider.uriFor(id).toString()
                        e.local = true
                        enforceCopyBudget()
                        save()
                    }
                }
            } catch (e: Exception) {
                Log.w(TAG, "copy failed: ${e.javaClass.simpleName}")
            } finally {
                tmp.delete()
            }
        }
    }

    /** At most MAX_ENTRIES entries; local copies at most MAX_COPY_BYTES in total (newest kept). */
    private fun trim() {
        val sorted = entries.sortedByDescending { it.opened }
        for (e in sorted.drop(MAX_ENTRIES)) {
            if (journaled(e.id)) continue // an unfinished overwrite still needs this entry's write permission
            entries.remove(e)
            if (e.local) localFile(e.id).delete()
            releasePermission(e)
        }
        enforceCopyBudget()
    }

    private fun enforceCopyBudget() {
        var total = 0L
        val newest = entries.maxByOrNull { it.opened }
        for (e in entries.sortedByDescending { it.opened }) {
            if (!e.local) continue
            total += localFile(e.id).length()
            if (total > MAX_COPY_BYTES && e !== newest) {
                localFile(e.id).delete()
                entries.remove(e) // its original permission is gone too: nothing left to reopen
            }
        }
    }

    private fun releasePermission(e: Entry) {
        if (e.local || journaled(e.id)) return
        try {
            val uri = Uri.parse(e.uri)
            val held = ctx.contentResolver.persistedUriPermissions.firstOrNull { it.uri == uri }
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or (if (held?.isWritePermission == true) Intent.FLAG_GRANT_WRITE_URI_PERMISSION else 0)
            ctx.contentResolver.releasePersistableUriPermission(uri, flags)
        } catch (_: Exception) {
        }
    }

    private fun newId(uri: Uri): String {
        val md = MessageDigest.getInstance("SHA-1")
        md.update("$uri|${System.nanoTime()}".toByteArray())
        return md.digest().take(8).joinToString("") { "%02x".format(it) }
    }

    private fun load() {
        try {
            val arr = JSONArray(prefs.getString("list", "[]"))
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                entries.add(Entry(o.getString("id"), o.getString("name"), o.optLong("size", -1), o.getString("uri"), o.optLong("opened"), o.optBoolean("local")))
            }
        } catch (e: Exception) {
            Log.w(TAG, "bad docs list, starting fresh")
        }
        // Drop entries whose local copy vanished (e.g. app data cleared partially).
        entries.removeAll { it.local && !localFile(it.id).exists() }
    }

    private fun save() {
        val arr = JSONArray()
        for (e in entries) arr.put(JSONObject().put("id", e.id).put("name", e.name).put("size", e.size).put("uri", e.uri).put("opened", e.opened).put("local", e.local))
        prefs.edit().putString("list", arr.toString()).apply()
    }

    companion object {
        private const val TAG = "BACA"
        const val MAX_ENTRIES = 40
        const val MAX_COPY_BYTES = 600L * 1024 * 1024
    }
}
