package com.baca.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import android.util.Log
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.util.Locale
import java.io.FileInputStream
import java.io.InputStream
import java.security.MessageDigest
import java.nio.channels.Channels

class MainActivity : Activity() {
    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private lateinit var docs: DocStore

    @Volatile private var trusted = false
    @Volatile private var jsReady = false
    @Volatile private var webDead = false
    @Volatile private var pending: JSONObject? = null // a document to open once the page is ready
    @Volatile private var reading = false
    @Volatile private var volumeKeys = false
    @Volatile private var insetTop = 0f
    @Volatile private var insetBottom = 0f

    // "Dengar" (read aloud): the phone's own text-to-speech engine, started on first use.
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var ttsWaiting: JSONObject? = null

    // "Simpan" (annotations): the page sends the new PDF in base64 chunks, then commits.
    private var saveToken: String? = null
    private var saveFile: File? = null
    private var saveName: String = "Dokumen.pdf"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        docs = DocStore(applicationContext)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        edgeToEdge()
        root = FrameLayout(this)
        web = WebView(this)
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
        web.setBackgroundColor(lastBackground())

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportZoom(false) // pinch is handled by the reader itself
            builtInZoomControls = false
            displayZoomControls = false
            textZoom = 100
            setSupportMultipleWindows(false)
            mediaPlaybackRequiresUserGesture = true
            if (Build.VERSION.SDK_INT >= 26) safeBrowsingEnabled = false // nothing is loaded from the web
        }
        web.isVerticalScrollBarEnabled = false
        web.isHorizontalScrollBarEnabled = false
        web.overScrollMode = View.OVER_SCROLL_NEVER
        web.addJavascriptInterface(Bridge(), "BacaNative")
        web.webViewClient = Client()
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                Log.i(TAG, "js ${m.messageLevel()}: ${m.message()}")
                return true
            }
        }
        root.setOnApplyWindowInsetsListener { _, insets -> onInsets(insets); insets }

        handleIntent(intent)
        web.loadUrl("$ORIGIN/index.html")
        // Leftovers of saves that never finished (picker abandoned, app killed); a pending one is younger.
        // Never the file an unfinished save still refers to (Gemini round 2, M13).
        Thread {
            resumePendingSave()
            val keep = saveFileOf(readPending())
            val old = System.currentTimeMillis() - 24 * 3600_000L
            savingDir().listFiles { f -> f.name.startsWith("save-") && f.lastModified() < old && f != keep }?.forEach { it.delete() }
        }.start()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        if (jsReady) send(JSONObject().put("type", "resume"))
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val ts = textScale(newConfig)
        if (BuildConfig.DEBUG) Log.d(TAG, "text scale font=${newConfig.fontScale} ui=$ts")
        if (jsReady) send(JSONObject().put("type", "system").put("dark", systemDark()).put("fontScale", ts))
    }

    override fun onDestroy() {
        tts?.shutdown()
        tts = null
        if (!webDead) web.destroy()
        super.onDestroy()
    }

    // ---------- incoming documents ----------
    private fun handleIntent(i: Intent?) {
        val tapAt = System.currentTimeMillis()
        val uris = incomingUris(i ?: return)
        if (uris.isEmpty()) {
            if (BuildConfig.DEBUG && i.action != Intent.ACTION_MAIN) Log.d(TAG, "incoming ${i.action?.substringAfterLast('.')} nothing usable (scheme=${i.data?.scheme})")
            return
        }
        val flags = i.flags
        val action = i.action?.substringAfterLast('.')
        // Reading the files can block a little (providers): do it off the UI thread.
        Thread {
            // Several PDFs shared at once: the first opens, the others go onto the shelf.
            val entries = uris.mapNotNull { docs.register(it, flags) }
            runOnUiThread {
                val first = entries.firstOrNull()
                if (first == null) {
                    Toast.makeText(this, "File ini nggak bisa dibuka (izin ditolak atau file hilang).", Toast.LENGTH_LONG).show()
                } else {
                    openInJs(first, external = true, tapAt = tapAt)
                    if (entries.size > 1) Toast.makeText(this, "${entries.size - 1} file lain masuk rak", Toast.LENGTH_SHORT).show()
                }
                if (BuildConfig.DEBUG) Log.d(TAG, "incoming $action uris=${uris.size} registered=${entries.size}")
            }
        }.start()
        // Consume it so a rotation or a return to the app does not reopen it.
        i.action = null
    }

    /** The documents an intent carries: VIEW data, SEND / SEND_MULTIPLE streams, or the clip data some apps use. */
    private fun incomingUris(i: Intent): List<Uri> {
        val out = mutableListOf<Uri>()
        when (i.action) {
            Intent.ACTION_VIEW -> i.data?.let { out.add(it) }
            Intent.ACTION_SEND -> {
                val u: Uri? = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                              else @Suppress("DEPRECATION") i.getParcelableExtra(Intent.EXTRA_STREAM)
                u?.let { out.add(it) }
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val list: List<Uri>? = if (Build.VERSION.SDK_INT >= 33) i.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                                       else @Suppress("DEPRECATION") i.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
                list?.let { out.addAll(it) }
            }
            else -> return out
        }
        if (out.isEmpty()) i.clipData?.let { c -> for (k in 0 until c.itemCount) c.getItemAt(k).uri?.let { out.add(it) } }
        // content:// only. A file:// URI is opened with NoTrix's own rights, so another app could point it at
        // NoTrix's private files; real file managers share content:// (file:// throws for them since Android 7).
        return out.filter { it.scheme == "content" }.distinct().take(MAX_INCOMING)
    }

    private val pendingLock = Any()

    /** [tapAt]: when the intent arrived; for a cold start, when the process started (closer to the user's tap). */
    private fun openInJs(e: DocStore.Entry, external: Boolean, tapAt: Long = 0L) {
        val doc = docJson(e).put("external", external)
        if (tapAt > 0) {
            val procAt = System.currentTimeMillis() - (SystemClock.elapsedRealtime() - android.os.Process.getStartElapsedRealtime())
            val cold = !jsReady && tapAt - procAt in 0..15_000
            doc.put("tapAt", if (cold) procAt else tapAt).put("cold", cold)
        }
        val now = synchronized(pendingLock) {
            if (!jsReady) pending = doc
            jsReady
        }
        if (now) send(JSONObject().put("type", "open").put("doc", doc))
    }

    private fun docJson(e: DocStore.Entry) = JSONObject().put("id", e.id).put("name", e.name).put("size", e.size).put("opened", e.opened)

    @Deprecated("Activity result API without AndroidX")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_SAVE) return onSaveTarget(resultCode, data)
        if (requestCode != REQ_PICK || resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        val flags = data.flags or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        Thread {
            val e = docs.register(uri, flags)
            runOnUiThread {
                if (e == null) Toast.makeText(this, "File ini nggak bisa dibuka.", Toast.LENGTH_LONG).show()
                else openInJs(e, external = false)
            }
        }.start()
    }

    // ---------- JS <-> native ----------
    private fun send(ev: JSONObject) {
        val js = "window.__bacaNative && window.__bacaNative(${JSONObject.quote(ev.toString())})"
        if (webDead) return
        web.post { if (!webDead) web.evaluateJavascript(js, null) }
    }

    /** One validated entry point (no other Java methods are reachable from JS). */
    inner class Bridge {
        @JavascriptInterface
        fun rpc(json: String?): String {
            if (!trusted) return "null"
            val req = try { JSONObject(json ?: return "null") } catch (_: Exception) { return "null" }
            return try { handle(req)?.toString() ?: "null" } catch (e: Exception) {
                Log.w(TAG, "rpc ${req.optString("m")} failed: ${e.javaClass.simpleName}")
                "null"
            }
        }
    }

    private fun handle(req: JSONObject): JSONObject? {
        when (req.optString("m")) {
            "ready" -> {
                val out = JSONObject()
                    .put("insets", JSONObject().put("top", insetTop).put("bottom", insetBottom))
                    .put("systemDark", systemDark())
                    // Android Settings > font size. textZoom stays 100 (it would also scale the PDF text layer and
                    // misplace selection), so the page scales its own UI text with this (M18, round 2).
                    .put("fontScale", textScale(resources.configuration))
                    // Files above this size load by parts. Debug builds use a tiny value so CI exercises it.
                    .put("rangeFrom", if (BuildConfig.DEBUG) 100_000 else 16_000_000)
                    .put("webview", if (Build.VERSION.SDK_INT >= 26) WebView.getCurrentWebViewPackage()?.versionName ?: "" else "")
                    .put("version", BuildConfig.VERSION_NAME)
                synchronized(pendingLock) {
                    jsReady = true
                    pending?.let { out.put("pending", it) }
                    pending = null
                }
                return out
            }
            "recents" -> {
                val arr = JSONArray()
                docs.list().forEach { arr.put(docJson(it)) }
                return JSONObject().put("list", arr)
            }
            "pick" -> runOnUiThread {
                val i = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/pdf")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
                try {
                    @Suppress("DEPRECATION") startActivityForResult(i, REQ_PICK)
                } catch (_: ActivityNotFoundException) {
                    Toast.makeText(this, "Pemilih file nggak ada di HP ini.", Toast.LENGTH_LONG).show()
                }
            }
            "remove" -> docs.remove(req.optString("id"))
            "share" -> {
                val e = docs.get(req.optString("id")) ?: return null
                runOnUiThread { share(e) }
            }
            "keepAwake" -> {
                val on = req.optBoolean("on")
                runOnUiThread {
                    if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
            "immersive" -> {
                val on = req.optBoolean("on")
                runOnUiThread { immersive(on) }
            }
            "volumeKeys" -> volumeKeys = req.optBoolean("on")
            "reading" -> reading = req.optBoolean("on")
            "chrome" -> {
                val dark = req.optBoolean("dark")
                val color = req.optString("color")
                if (!Regex("^#[0-9a-fA-F]{6}$").matches(color)) return null
                runOnUiThread { chrome(dark, Color.parseColor(color)) }
            }
            "openUrl" -> {
                val u = Uri.parse(req.optString("url"))
                if (u.scheme !in setOf("http", "https", "mailto", "tel")) return null
                runOnUiThread { openExternal(u) }
            }
            "exit" -> runOnUiThread { moveTaskToBack(true) }
            "brightness" -> {
                // -1 = follow the phone; 0..100 = this window only (the phone's setting is not touched).
                val v = req.optInt("value", -1)
                val b = if (v < 0) WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE else (v.coerceIn(0, 100) / 100f).coerceAtLeast(0.02f)
                runOnUiThread {
                    // Only touch the window when the value changes (each change relayouts the window).
                    if (window.attributes.screenBrightness != b) window.attributes = window.attributes.apply { screenBrightness = b }
                }
            }
            "lockRotation" -> {
                val on = req.optBoolean("on")
                val o = if (on) ActivityInfo.SCREEN_ORIENTATION_LOCKED else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                runOnUiThread { if (requestedOrientation != o) requestedOrientation = o }
            }
            "ttsSpeak" -> {
                val id = req.optString("id").take(40)
                val text = req.optString("text").take(TextToSpeech.getMaxSpeechInputLength())
                val rate = req.optDouble("rate", 1.0).toFloat().coerceIn(0.5f, 3f)
                if (id.isEmpty() || text.isBlank()) return null
                val job = JSONObject().put("id", id).put("text", text).put("rate", rate.toDouble())
                runOnUiThread { speak(job) }
            }
            "ttsStop" -> runOnUiThread { ttsWaiting = null; tts?.stop() }
            "canWrite" -> return JSONObject().put("ok", docs.canWrite(req.optString("id"))).put("local", docs.get(req.optString("id"))?.local == true)
            "saveChunk" -> return JSONObject().put("ok", saveChunk(req))
            "saveCommit" -> return JSONObject().put("ok", saveCommit(req))
        }
        return null
    }

    // ---------- read aloud ----------
    private fun speak(job: JSONObject) {
        val t = tts
        if (t == null) {
            ttsWaiting = job
            tts = TextToSpeech(this) { status -> runOnUiThread { onTtsInit(status) } }
            return
        }
        if (!ttsReady) { ttsWaiting = job; return }
        t.setSpeechRate(job.optDouble("rate", 1.0).toFloat())
        val r = t.speak(job.getString("text"), TextToSpeech.QUEUE_FLUSH, null, job.getString("id"))
        if (r != TextToSpeech.SUCCESS) ttsEvent(job.getString("id"), "error")
    }

    private fun onTtsInit(status: Int) {
        val t = tts ?: return
        if (status != TextToSpeech.SUCCESS) {
            Log.w(TAG, "tts init failed $status")
            tts = null
            ttsWaiting?.let { ttsEvent(it.getString("id"), "error") }
            ttsWaiting = null
            send(JSONObject().put("type", "tts").put("state", "unavailable"))
            return
        }
        val id = Locale("id", "ID")
        val ok = t.isLanguageAvailable(id) >= TextToSpeech.LANG_AVAILABLE
        if (ok) t.language = id
        if (BuildConfig.DEBUG) Log.d(TAG, "tts ready indonesian=$ok")
        send(JSONObject().put("type", "tts").put("state", "ready").put("indonesian", ok))
        t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String) {}
            override fun onDone(utteranceId: String) = ttsEvent(utteranceId, "done")
            @Deprecated("old API") override fun onError(utteranceId: String) = ttsEvent(utteranceId, "error")
            override fun onError(utteranceId: String, errorCode: Int) = ttsEvent(utteranceId, "error")
            override fun onStop(utteranceId: String, interrupted: Boolean) = ttsEvent(utteranceId, "stopped")
        })
        ttsReady = true
        ttsWaiting?.let { speak(it) }
        ttsWaiting = null
    }

    private fun ttsEvent(id: String, state: String) = send(JSONObject().put("type", "tts").put("id", id).put("state", state))

    // ---------- saving annotated PDFs ----------
    // The new PDF arrives in numbered base64 chunks; the shell hashes what it decodes (SHA-256) and saveCommit checks
    // the byte count and that hash against the one the page computed from its own bytes (GPT round 2, G34).
    // "Copy" keeps a small state file through the whole operation, written atomically: "picking" before the folder
    // picker opens (if Android kills NoTrix meanwhile, the Activity that gets the result reads it back), "writing"
    // with the chosen URI before the copy starts (if NoTrix dies while writing, the next start writes it again).
    // The temporary PDF is kept until the copy is confirmed (GPT G33, Gemini M13).
    private var saveNext = 0
    private var saveDigest: MessageDigest? = null
    private fun savingDir() = File(filesDir, "saving").apply { mkdirs() }
    private fun pendingFile() = File(savingDir(), "pending.json")
    private fun readPending(): JSONObject? = try { JSONObject(pendingFile().readText()) } catch (_: Exception) { null }
    private fun saveFileOf(rec: JSONObject?) =
        rec?.optString("file")?.takeIf { Regex("^save-[a-z0-9]{6,24}\\.pdf$").matches(it) }?.let { File(savingDir(), it) }

    private fun saveChunk(req: JSONObject): Boolean {
        val token = req.optString("token")
        if (!Regex("^[a-z0-9]{6,24}$").matches(token)) return false
        val index = req.optInt("index", -1)
        if (index == 0) {
            saveFile?.takeIf { it != saveFileOf(readPending()) }?.delete()
            saveToken = token
            saveNext = 0
            saveDigest = MessageDigest.getInstance("SHA-256")
            saveFile = File(savingDir(), "save-$token.pdf").apply { delete() }
        }
        val f = saveFile ?: return false
        if (token != saveToken || index != saveNext) return false // a lost, repeated or reordered chunk
        val bytes = try { Base64.decode(req.optString("b64"), Base64.DEFAULT) } catch (_: Exception) { return false }
        if (f.length() + bytes.size > MAX_SAVE_BYTES) return false
        FileOutputStream(f, true).use { it.write(bytes) }
        saveDigest?.update(bytes)
        saveNext++
        return true
    }

    /** mode "over": replace the open document; mode "copy": ask where to save a new file. Result: "saved" event. */
    private fun saveCommit(req: JSONObject): Boolean {
        val token = req.optString("token")
        val f = saveFile
        if (token != saveToken || f == null || f.length() == 0L) return false
        if (f.length() != req.optLong("total", -1)) return false // not every byte arrived
        val sha = saveDigest?.let { hex(it.digest()) }
        saveDigest = null
        if (sha == null || sha != req.optString("sha256")) {
            Log.w(TAG, "save refused: SHA-256 does not match the page's")
            return false
        }
        // The file must at least look like a PDF.
        val head = ByteArray(5).also { b -> f.inputStream().use { it.read(b) } }
        if (String(head) != "%PDF-") return false
        when (req.optString("mode")) {
            "over" -> {
                val id = req.optString("id")
                Thread {
                    val e = docs.overwrite(id, f)
                    f.delete()
                    val short = docs.lastShortBy
                    savedEvent(token, e, when {
                        e != null -> null
                        short > 0 -> "Ruang HP kurang ${(short + (1L shl 20) - 1) shr 20} MB buat menimpa dengan aman. File lamanya tetap utuh."
                        short < 0 -> "Ruang HP nggak cukup buat menyimpan cadangan file ini dulu. File lamanya tetap utuh."
                        else -> "Gagal menimpa file ini. File lamanya tetap utuh."
                    })
                }.start()
            }
            "copy" -> {
                saveName = req.optString("name").replace(Regex("[\\/:*?\"<>|\u0000-\u001f]"), "_").take(120).ifBlank { "Dokumen.pdf" }
                try {
                    writeAtomic(pendingFile(), JSONObject().put("token", token).put("file", f.name).put("name", saveName)
                        .put("state", "picking").put("at", System.currentTimeMillis()).toString())
                } catch (ex: Exception) {
                    Log.w(TAG, "pending save record failed: ${ex.javaClass.simpleName}")
                    return false
                }
                runOnUiThread {
                    val i = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/pdf")
                        .putExtra(Intent.EXTRA_TITLE, saveName)
                    try {
                        @Suppress("DEPRECATION") startActivityForResult(i, REQ_SAVE)
                    } catch (_: ActivityNotFoundException) {
                        pendingFile().delete()
                        savedEvent(token, null, "Pemilih folder nggak ada di HP ini.")
                    }
                }
            }
            else -> return false
        }
        return true
    }

    private fun onSaveTarget(resultCode: Int, data: Intent?) {
        // This Activity may be a new one (Android killed NoTrix while the picker was open): then the record on
        // disk is the only thing that still knows what to save, and the page that asked is gone.
        val rec = readPending()?.takeIf { saveToken == null || it.optString("token") == saveToken } // not an older, abandoned save
        val recovered = saveToken == null
        val token = saveToken ?: rec?.optString("token")?.takeIf { it.isNotEmpty() } ?: return
        val f = saveFile ?: saveFileOf(rec)
        if (BuildConfig.DEBUG) Log.d(TAG, "save target result=$resultCode recovered=$recovered file=${f?.exists()}")
        val uri = data?.data
        if (resultCode != RESULT_OK || uri == null || f == null || !f.exists()) {
            pendingFile().delete()
            f?.delete()
            if (uri != null) deleteEmpty(uri)
            send(JSONObject().put("type", "saved").put("token", token).put("ok", false).put("cancelled", resultCode != RESULT_OK))
            if (recovered && resultCode == RESULT_OK) Toast.makeText(this, "Coretan gagal disimpan.", Toast.LENGTH_LONG).show()
            return
        }
        val grant = data.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        // Keep access to the chosen file across a restart, then record that writing starts. Without the grant a
        // restarted NoTrix cannot write there: finishCopy then keeps the marks on the shelf instead (GPT G42).
        try { contentResolver.takePersistableUriPermission(uri, grant) } catch (ex: Exception) {
            Log.w(TAG, "save: no persistable grant (${ex.javaClass.simpleName}); a restart mid-write keeps the copy on the shelf")
        }
        val name = rec?.optString("name")?.takeIf { it.isNotEmpty() } ?: saveName
        try {
            writeAtomic(pendingFile(), JSONObject().put("token", token).put("file", f.name).put("name", name)
                .put("state", "writing").put("dest", uri.toString()).put("at", System.currentTimeMillis()).toString())
        } catch (ex: Exception) {
            // No record = no recovery if NoTrix dies mid-write (GPT G42): do not start the write. Keep the marks as a
            // NoTrix copy instead (renamed in place, needs no free space), and drop the empty document the picker made.
            Log.w(TAG, "save: writing record failed (${ex.javaClass.simpleName}); kept on the shelf instead")
            deleteEmpty(uri)
            pendingFile().delete()
            val kept = docs.adopt(f, name)
            savedEvent(token, null, if (kept != null) "Memori HP penuh, jadi coretan disimpan di rak NoTrix, bukan di folder itu."
                else "Gagal menyimpan: memori HP penuh.")
            if (kept != null && recovered) openInJs(kept, false)
            return
        }
        Thread { finishCopy(token, f, uri, grant or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION, name, recovered) }.start()
    }

    /** Writes the saved PDF [f] to [uri] (a new document from the picker), checks it, registers it. */
    private fun finishCopy(token: String, f: File, uri: Uri, flags: Int, name: String, recovered: Boolean) {
        var e: DocStore.Entry? = null
        try {
            // Read back and compared (GPT G41). A new document has no old content at stake, so one that cannot be
            // read back is accepted on the byte count.
            SafeIo.writeChecked(docs.target(uri), f, mustVerify = false)
            e = docs.register(uri, flags)
            if (BuildConfig.DEBUG) Log.d(TAG, "save copy ok bytes=${f.length()} recovered=$recovered")
            pendingFile().delete()
            f.delete()
        } catch (ex: Exception) {
            Log.w(TAG, "save copy failed: ${ex.javaClass.simpleName} ${ex.message}")
            deleteAny(uri) // a half-written new document is worse than none
            pendingFile().delete()
            // The page that holds the marks is gone after a restart: keep them on the shelf instead of losing them.
            val kept = if (recovered) docs.adopt(f, name) else null.also { f.delete() }
            if (kept != null) {
                runOnUiThread {
                    Toast.makeText(this, "Folder itu nggak bisa ditulis. Coretan disimpan di rak NoTrix.", Toast.LENGTH_LONG).show()
                    openInJs(kept, false)
                }
                return
            }
        }
        savedEvent(token, e, if (e == null) "Gagal menyimpan ke folder itu." else null)
        if (recovered) runOnUiThread {
            Toast.makeText(this, if (e != null) "Coretan tersimpan: $name" else "Coretan gagal disimpan.", Toast.LENGTH_LONG).show()
            if (e != null) openInJs(e, false)
        }
    }

    /** At start: finish a copy that NoTrix was writing when it died; drop records nobody will ever answer. */
    private fun resumePendingSave() {
        val rec = readPending() ?: return
        val f = saveFileOf(rec)
        val age = System.currentTimeMillis() - rec.optLong("at")
        when {
            rec.optString("state") == "writing" && f != null && f.exists() && rec.optString("dest").startsWith("content://") -> {
                if (BuildConfig.DEBUG) Log.d(TAG, "resuming an unfinished save copy")
                val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                finishCopy(rec.optString("token"), f, Uri.parse(rec.optString("dest")), flags, rec.optString("name", "Dokumen.pdf"), recovered = true)
            }
            f == null || !f.exists() || age > 7 * 24 * 3600_000L -> {
                pendingFile().delete()
                f?.delete()
            }
        }
    }

    /** The picker creates the document before we write: never leave an empty PDF behind. */
    private fun deleteEmpty(uri: Uri) {
        try {
            if (docs.sizeOf(uri) <= 0L) android.provider.DocumentsContract.deleteDocument(contentResolver, uri)
        } catch (_: Exception) {}
    }

    private fun deleteAny(uri: Uri) {
        try { android.provider.DocumentsContract.deleteDocument(contentResolver, uri) } catch (_: Exception) {}
    }

    private fun savedEvent(token: String, e: DocStore.Entry?, error: String?) {
        val ev = JSONObject().put("type", "saved").put("token", token).put("ok", e != null)
        if (e != null) ev.put("doc", docJson(e))
        if (error != null) ev.put("error", error)
        send(ev)
    }

    // ---------- serving the app and the documents ----------
    private inner class Client : WebViewClient() {
        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
            trusted = Uri.parse(url).let { it.scheme == "https" && it.host == HOST }
            jsReady = false
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val u = request.url
            if (u.scheme == "https" && u.host == HOST) return false
            // Links inside PDFs: open in the browser / mail app, never inside the reader.
            if (u.scheme in setOf("http", "https", "mailto", "tel")) openExternal(u)
            return true
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val u = request.url
            if (u.scheme != "https" || u.host != HOST) return status(403, "Forbidden") // offline by design
            val path = u.path ?: "/"
            if (!path.startsWith("/doc/")) return serveAsset(path)
            if (BuildConfig.DEBUG) Log.d(TAG, "doc request ${request.method} range=${request.requestHeaders.entries.firstOrNull { it.key.equals("Range", true) }?.value}")
            return try {
                serveDoc(path.removePrefix("/doc/"), u.getQueryParameter("from"), u.getQueryParameter("to"))
            } catch (ex: Exception) {
                Log.w(TAG, "doc request failed: ${ex.javaClass.simpleName} ${ex.message}")
                status(500, "Error")
            }
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // A huge PDF can take the renderer down; start over instead of crashing the app.
            Log.w(TAG, "renderer gone (crash=${detail.didCrash()})")
            // This WebView is unusable now: take it out and destroy it before starting over.
            webDead = true
            jsReady = false
            root.removeView(view)
            view.destroy()
            recreate()
            return true
        }
    }

    private fun serveAsset(rawPath: String): WebResourceResponse {
        var p = rawPath.trimStart('/')
        if (p.isEmpty()) p = "index.html"
        if (p.split('/').any { it == ".." || it.isEmpty() }) return status(404, "Not Found")
        val ext = p.substringAfterLast('.', "").lowercase()
        val mime = MIME[ext] ?: "application/octet-stream"
        return try {
            val stream = assets.open(p)
            val enc = if (mime.startsWith("text/") || mime.endsWith("json")) "utf-8" else null
            WebResourceResponse(mime, enc, 200, "OK", mapOf("Cache-Control" to "no-cache"), stream)
        } catch (_: Exception) {
            status(404, "Not Found")
        }
    }

    /**
     * Streams the PDF. A part of it is asked for as /doc/<id>?from=X&to=Y (bytes X..Y inclusive), never with an
     * HTTP Range header: WebView applies a Range header to whatever stream shouldInterceptRequest returns (it
     * skips `from` bytes and sets its own Content-Length from available(); Chromium
     * components/embedder_support/android/util/input_stream_reader.cc), so a part served as 206 broke after
     * the first chunk ("Failed to fetch" for any range not starting inside the first part).
     */
    private fun serveDoc(rawId: String, fromParam: String?, toParam: String?): WebResourceResponse {
        val id = Uri.decode(rawId)
        val e = docs.get(id) ?: return status(404, "Not Found")
        docs.touch(id)
        val afd = try {
            contentResolver.openAssetFileDescriptor(Uri.parse(e.uri), "r")
        } catch (ex: Exception) {
            Log.w(TAG, "doc open failed: ${ex.javaClass.simpleName}")
            null
        } ?: return status(404, "Not Found")
        val start0 = afd.startOffset
        // UNKNOWN_LENGTH means "from startOffset to the end of the file".
        val length = if (afd.length >= 0) afd.length else afd.parcelFileDescriptor.statSize - afd.startOffset
        val fis = FileInputStream(afd.fileDescriptor)
        val ch = fis.channel
        val seekable = length > 0 && try { ch.position(start0); true } catch (_: Exception) { false }
        val base = mutableMapOf("Content-Type" to "application/pdf", "Cache-Control" to "no-store")
        if (length > 0) base["X-Doc-Length"] = length.toString()
        // Which version of the file this is: a hash of its length and first and last 4 KB (a rewritten PDF changes
        // its tail: the cross-reference table). Content, not file identity: when the background copy of a shared
        // file finishes, parts start coming from the copy and must still count as the same file. The reader refuses
        // a part from another version (GPT round 2, G31).
        if (seekable) versionOf(e.uri, afd, ch, start0, length)?.let { base["X-Doc-Version"] = it }
        if (fromParam != null) {
            val from = fromParam.toLongOrNull()
            val to = (toParam?.toLongOrNull() ?: (length - 1)).coerceAtMost(length - 1)
            if (!seekable || from == null || from < 0 || from >= length || to < from) {
                afd.close()
                return WebResourceResponse("text/plain", "utf-8", 416, "Range Not Satisfiable", base, empty())
            }
            ch.position(start0 + from)
            val n = to - from + 1
            if (BuildConfig.DEBUG) Log.d(TAG, "part $from-$to/$length")
            base["Content-Length"] = n.toString()
            return WebResourceResponse("application/pdf", null, 200, "OK", base, Limited(Channels.newInputStream(ch), n) { afd.close() })
        }
        if (length > 0) base["Content-Length"] = length.toString()
        val body: InputStream = if (seekable) Limited(Channels.newInputStream(ch), length) { afd.close() } else afd.createInputStream()
        return WebResourceResponse("application/pdf", null, 200, "OK", base, body)
    }

    private val versions = object : LinkedHashMap<String, String>(16, .75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?) = size > 32
    }

    /** Content version of a document, computed once per underlying file (keyed by its fstat identity). */
    private fun versionOf(uri: String, afd: android.content.res.AssetFileDescriptor, ch: java.nio.channels.FileChannel, start0: Long, length: Long): String? = try {
        val st = android.system.Os.fstat(afd.fileDescriptor)
        val key = "$uri|${st.st_dev}|${st.st_ino}|${st.st_mtime}|$length"
        synchronized(versions) { versions[key] } ?: run {
            val md = MessageDigest.getInstance("SHA-256")
            md.update(length.toString().toByteArray())
            val n = minOf(4096L, length).toInt()
            for (pos in listOf(start0, start0 + length - n)) {
                val buf = java.nio.ByteBuffer.allocate(n)
                while (buf.hasRemaining() && ch.read(buf, pos + buf.position()) > 0) {}
                md.update(buf.array(), 0, buf.position())
            }
            hex(md.digest()).take(20).also { v -> synchronized(versions) { versions[key] = v } }
        }
    } catch (_: Exception) {
        null
    }

    private fun status(code: Int, reason: String) = WebResourceResponse("text/plain", "utf-8", code, reason, mapOf("Cache-Control" to "no-store"), empty())
    private fun empty() = ByteArrayInputStream(ByteArray(0))

    /** Reads at most [limit] bytes, then closes the underlying file. */
    private class Limited(private val inner: InputStream, private var limit: Long, private val onClose: () -> Unit) : InputStream() {
        private var closed = false
        override fun read(): Int {
            if (limit <= 0) return -1
            val b = inner.read()
            if (b >= 0) limit--
            return b
        }
        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (limit <= 0) return -1
            val n = try {
                inner.read(b, off, minOf(len.toLong(), limit).toInt())
            } catch (ex: java.io.IOException) {
                Log.w(TAG, "doc stream read failed: ${ex.javaClass.simpleName} ${ex.message}")
                throw ex
            }
            if (n > 0) limit -= n
            return n
        }
        // A local file: exactly `limit` bytes are left. WebView uses available() as the Content-Length.
        override fun available() = minOf(limit, Int.MAX_VALUE.toLong()).toInt()
        override fun close() {
            if (closed) return
            closed = true
            try { inner.close() } finally { onClose() }
        }
    }

    // ---------- window: insets, immersive, colours ----------
    private fun edgeToEdge() {
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        }
        if (Build.VERSION.SDK_INT >= 28) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        if (Build.VERSION.SDK_INT >= 29) {
            window.isNavigationBarContrastEnforced = false
        }
    }

    private fun onInsets(insets: WindowInsets) {
        val d = resources.displayMetrics.density
        var top: Int
        var bottom: Int
        var ime = 0
        if (Build.VERSION.SDK_INT >= 30) {
            // "Ignoring visibility": the same values while the bars are hidden, so the page does not jump.
            val bars = insets.getInsetsIgnoringVisibility(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            top = bars.top
            bottom = bars.bottom
            ime = insets.getInsets(WindowInsets.Type.ime()).bottom
        } else {
            @Suppress("DEPRECATION")
            run { top = insets.stableInsetTop; bottom = insets.stableInsetBottom; ime = (insets.systemWindowInsetBottom - insets.stableInsetBottom).coerceAtLeast(0) }
        }
        // Keyboard open: shrink the web view so dialogs and the search field stay visible.
        root.setPadding(0, 0, 0, if (ime > bottom) ime else 0)
        insetTop = top / d
        insetBottom = if (ime > bottom) 0f else bottom / d
        if (jsReady) send(JSONObject().put("type", "insets").put("top", insetTop).put("bottom", insetBottom))
    }

    private fun immersive(on: Boolean) {
        if (Build.VERSION.SDK_INT >= 30) {
            val c = window.insetsController ?: return
            if (on) {
                c.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                c.hide(WindowInsets.Type.systemBars())
            } else c.show(WindowInsets.Type.systemBars())
        } else {
            @Suppress("DEPRECATION")
            val baseFlags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            @Suppress("DEPRECATION")
            val hide = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            @Suppress("DEPRECATION")
            val keepLight = window.decorView.systemUiVisibility and (View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR)
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = baseFlags or keepLight or (if (on) hide else 0)
        }
    }

    private fun chrome(dark: Boolean, bg: Int) {
        web.setBackgroundColor(bg)
        window.decorView.setBackgroundColor(bg)
        getSharedPreferences("ui", MODE_PRIVATE).edit().putInt("bg", bg).apply()
        if (Build.VERSION.SDK_INT >= 30) {
            val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (dark) 0 else mask, mask)
        } else {
            @Suppress("DEPRECATION")
            var f = window.decorView.systemUiVisibility
            @Suppress("DEPRECATION")
            val light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
            f = if (dark) f and light.inv() else f or light
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = f
        }
    }

    private fun lastBackground(): Int {
        val fallback = if (systemDark()) Color.parseColor("#17181B") else Color.parseColor("#F7F5F0")
        return getSharedPreferences("ui", MODE_PRIVATE).getInt("bg", fallback)
    }

    private fun systemDark() = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    // ---------- keys, back, share, links ----------
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val k = event.keyCode
        if (BuildConfig.DEBUG && (k == KeyEvent.KEYCODE_VOLUME_DOWN || k == KeyEvent.KEYCODE_VOLUME_UP) && event.action == KeyEvent.ACTION_DOWN) {
            Log.d(TAG, "volume key reading=$reading enabled=$volumeKeys ready=$jsReady")
        }
        if (reading && volumeKeys && (k == KeyEvent.KEYCODE_VOLUME_DOWN || k == KeyEvent.KEYCODE_VOLUME_UP)) {
            if (event.action == KeyEvent.ACTION_DOWN) send(JSONObject().put("type", "volume").put("dir", if (k == KeyEvent.KEYCODE_VOLUME_DOWN) 1 else -1))
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    // The manifest opts out of predictive back (enableOnBackInvokedCallback="false", GPT G44): with targetSdk 35 that
    // is already the default, and the explicit opt-out keeps this path when targetSdk moves to 36, where the default
    // flips and onBackPressed would stop being called. Moving to OnBackInvokedCallback needs a real-phone test first.
    @Deprecated("Predictive back is opted out in the manifest; this is still called on all supported versions")
    override fun onBackPressed() {
        if (!jsReady) {
            moveTaskToBack(true)
            return
        }
        if (BuildConfig.DEBUG) Log.d(TAG, "back pressed")
        web.evaluateJavascript("window.Baca ? window.Baca.back() : false") { r ->
            if (BuildConfig.DEBUG) Log.d(TAG, "back handled by page: $r")
            // Not handled in the page (home screen, or a file opened from another app): leave, but keep
            // the app warm so the next "Buka dengan" opens instantly.
            if (r != "true") {
                val moved = moveTaskToBack(true)
                if (BuildConfig.DEBUG) Log.d(TAG, "moved to back: $moved")
                // Android 12+: the default Back of a task root also only moves the task back (process stays warm).
                if (!moved) @Suppress("DEPRECATION") super.onBackPressed()
            }
        }
    }

    /**
     * The phone's text size as one factor for NoTrix's UI text. Android 14+ grows large text less than small text
     * (non-linear, up to 200 %), so the factor is read off the phone's own curve at 14 sp, NoTrix's body text, instead
     * of the raw fontScale (GPT G46). The page clamps it (uiFontScale in web/js/logic.js).
     */
    private fun textScale(c: Configuration): Double {
        // applyDimension(SP) follows the non-linear curve on Android 14+ (the metrics carry it) and is
        // fontScale x density before that, so the ratio is right on every version.
        val dm = if (c == resources.configuration) resources.displayMetrics else createConfigurationContext(c).resources.displayMetrics
        val px = android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_SP, 14f, dm)
        return if (px > 0f && dm.density > 0f) (px / (14f * dm.density)).toDouble() else c.fontScale.toDouble()
    }

    private fun share(e: DocStore.Entry) {
        val uri = Uri.parse(e.uri)
        val i = Intent(Intent.ACTION_SEND).setType("application/pdf").putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        i.clipData = ClipData.newRawUri(e.name, uri)
        try {
            startActivity(Intent.createChooser(i, "Bagikan ${e.name}"))
        } catch (_: Exception) {
            Toast.makeText(this, "Nggak bisa dibagikan.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun openExternal(u: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "Nggak ada aplikasi buat membuka tautan ini.", Toast.LENGTH_SHORT).show()
        }
    }

    companion object {
        private const val TAG = "BACA"
        private const val REQ_PICK = 7
        private const val REQ_SAVE = 8
        private const val MAX_SAVE_BYTES = 700L * 1024 * 1024
        const val MAX_INCOMING = 20
        const val HOST = "appassets.androidplatform.net"
        const val ORIGIN = "https://$HOST"
        private val MIME = mapOf(
            "html" to "text/html", "js" to "text/javascript", "mjs" to "text/javascript", "css" to "text/css",
            "svg" to "image/svg+xml", "json" to "application/json", "webmanifest" to "application/manifest+json",
            "wasm" to "application/wasm", "png" to "image/png", "gif" to "image/gif", "ttf" to "font/ttf",
            "pfb" to "application/octet-stream", "bcmap" to "application/octet-stream", "icc" to "application/octet-stream",
        )
    }
}
