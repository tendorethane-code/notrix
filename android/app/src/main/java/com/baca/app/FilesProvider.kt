package com.baca.app

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/**
 * Serves Baca's own copies (files/docs/<name>.pdf), read-only. Not exported: other apps only get a file when
 * Baca shares it with a one-time read grant ("Bagikan file").
 */
class FilesProvider : ContentProvider() {
    override fun onCreate() = true

    private fun fileFor(uri: Uri): File {
        val seg = uri.lastPathSegment ?: throw FileNotFoundException()
        if (uri.pathSegments.size != 1 || !NAME_RE.matches(seg)) throw FileNotFoundException()
        val f = File(File(context!!.filesDir, "docs"), seg)
        if (!f.isFile) throw FileNotFoundException()
        return f
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r") throw SecurityException("read-only")
        return ParcelFileDescriptor.open(fileFor(uri), ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor {
        val f = fileFor(uri)
        val id = f.name.removeSuffix(".pdf")
        // Show the original file name to the receiving app, not the internal id.
        val name = DocNames.lookup(context!!, id) ?: f.name
        val cols = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        val c = MatrixCursor(cols)
        c.addRow(cols.map { col ->
            when (col) {
                OpenableColumns.DISPLAY_NAME -> name
                OpenableColumns.SIZE -> f.length()
                else -> null
            }
        }.toTypedArray())
        return c
    }

    override fun getType(uri: Uri) = "application/pdf"
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0

    companion object {
        const val AUTHORITY = "com.baca.app.files"
        private val NAME_RE = Regex("^[A-Za-z0-9_-]{1,64}\\.pdf$")
        fun uriFor(id: String): Uri = Uri.parse("content://$AUTHORITY/$id.pdf")
    }
}

/** Reads a document's display name from the saved list without needing the live DocStore. */
object DocNames {
    fun lookup(ctx: android.content.Context, id: String): String? = try {
        val arr = org.json.JSONArray(ctx.getSharedPreferences("docs", android.content.Context.MODE_PRIVATE).getString("list", "[]"))
        (0 until arr.length()).map { arr.getJSONObject(it) }.firstOrNull { it.optString("id") == id }?.optString("name")
    } catch (_: Exception) {
        null
    }
}
