plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val appVersion = "0.3.0"

android {
    namespace = "com.baca.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.baca.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 5
        versionName = appVersion
    }

    // Release key: NOT in this public repo. CI's release job writes it from the repository secrets
    // NOTRIX_KEYSTORE_B64 / NOTRIX_KEYSTORE_PASSWORD and passes the path in NOTRIX_KEYSTORE. Without it every
    // build is signed with the Android debug key (fine for tests; such an APK cannot update an installed NoTrix).
    val releaseKeystore = System.getenv("NOTRIX_KEYSTORE")?.takeIf { it.isNotBlank() }?.let { file(it) }
    val releasePassword = System.getenv("NOTRIX_KEYSTORE_PASSWORD")
    signingConfigs {
        if (releaseKeystore != null && releaseKeystore.exists() && !releasePassword.isNullOrEmpty()) {
            create("notrix") {
                storeFile = releaseKeystore
                storePassword = releasePassword
                keyAlias = "baca"
                keyPassword = releasePassword
            }
        }
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("notrix") ?: signingConfigs.getByName("debug")
        }
        getByName("debug") {
            signingConfigs.findByName("notrix")?.let { signingConfig = it }
        }
    }
    // The reader UI is the web app in web/ (index.html at the asset root).
    sourceSets {
        getByName("main").assets.srcDirs("../../web")
    }
    androidResources {
        // Keep PDF.js data files (cmaps, fonts, wasm) uncompressed: faster to serve.
        noCompress += listOf("bcmap", "pfb", "ttf", "wasm", "icc")
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    // JVM tests of SafeIo (src/test): plain java.io, no device needed.
    testImplementation("junit:junit:4.13.2")
}

val checkWebVendor by tasks.registering {
    val marker = file("../../web/vendor/pdfjs/pdf.min.mjs")
    doLast {
        if (!marker.exists()) throw GradleException("PDF.js belum disalin: jalankan `npm ci && npm run vendor` di root repo dulu.")
    }
}
tasks.named("preBuild") { dependsOn(checkWebVendor) }
