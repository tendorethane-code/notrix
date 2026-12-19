package com.baca.app

import java.io.File
import java.io.FileOutputStream

/**
 * Writes [text] to [f] so that a crash leaves either the old file or the whole new one: a temporary file is
 * written and synced to disk, then renamed over [f] (rename is atomic within one directory).
 */
fun writeAtomic(f: File, text: String) {
    val tmp = File(f.parentFile, f.name + ".tmp")
    FileOutputStream(tmp).use { out ->
        out.write(text.toByteArray())
        out.fd.sync()
    }
    if (!tmp.renameTo(f)) {
        tmp.delete()
        throw java.io.IOException("could not publish ${f.name}")
    }
}

/** Lowercase hex of [bytes]. */
fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
