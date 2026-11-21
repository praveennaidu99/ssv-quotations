/* =========================================================
   build-apk.mjs — builds the Android APK.

   Why this exists rather than just calling gradlew: this machine has a user-level
   C:\Users\<you>\.gradle\gradle.properties pinning org.gradle.java.home to JDK 17, and a
   user-level property BEATS the project's own. Capacitor 7's Android library is compiled
   at source level 21, so a 17 javac refuses it outright with "invalid source release: 21".
   Only a command-line -D wins over the user file, and putting that in a script means the
   knowledge lives in the project instead of in somebody's terminal history.

   The user's global Gradle configuration is deliberately left alone — it belongs to their
   other Android work, not to this project.

       node build-apk.mjs            debug APK
       node build-apk.mjs --release  unsigned release APK
   ========================================================= */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ANDROID = path.join(HERE, 'android');
const release = process.argv.includes('--release');

/* ---- the JDK the Capacitor libraries need ---- */
const JDK_CANDIDATES = [
  process.env.SSV_JDK21,
  'C:/Program Files/Microsoft/jdk-21.0.11.10-hotspot',
  'C:/Program Files/Eclipse Adoptium/jdk-21',
  'C:/Program Files/Java/jdk-21'
].filter(Boolean);
const jdk = JDK_CANDIDATES.find((p) => fs.existsSync(path.join(p, 'bin', 'javac.exe')) ||
                                       fs.existsSync(path.join(p, 'bin', 'javac')));
if (!jdk) {
  throw new Error('a Java 21 JDK is required and none was found. Looked in:\n  ' +
                  JDK_CANDIDATES.join('\n  ') +
                  '\nSet SSV_JDK21 to the JDK 21 folder and run again.');
}

/* ---- the Android SDK ---- */
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
            path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
if (!fs.existsSync(sdk)) throw new Error('the Android SDK was not found at ' + sdk);

/* ---- the APK must not be built from a stale copy of the app ----
   Capacitor copies www into the native project; Gradle then packages whatever is sitting
   there. Edit the application, forget `cap sync`, and the build succeeds while shipping
   the previous version — which is exactly what happened once here, and the only symptom is
   a phone quietly running old code. */
const staged = path.join(HERE, 'www', 'index.html');
const copied = path.join(ANDROID, 'app', 'src', 'main', 'assets', 'public', 'index.html');
if (!fs.existsSync(staged)) {
  throw new Error('phone/www is not staged. Run: npm run stage');
}
if (!fs.existsSync(copied) || fs.readFileSync(staged, 'utf8') !== fs.readFileSync(copied, 'utf8')) {
  throw new Error('the native project holds a different copy of the application than ' +
                  'phone/www.\nThe APK would ship the old one. Run:  npm run sync');
}

const task = release ? 'assembleRelease' : 'assembleDebug';
console.log('building ' + task + '\n  JDK ' + jdk + '\n  SDK ' + sdk);

/* gradlew is a .bat, so it goes through cmd.exe, and both this project's path and the
   JDK's contain spaces — hence the quotes around each. Node already wraps the whole line
   in one more pair for `cmd /d /s /c`, so adding another here breaks the parse; the full
   path is used rather than a relative one because this machine does not put the current
   directory on cmd's search path. */
const gradlew = path.join(ANDROID, 'gradlew.bat');
execSync(`"${gradlew}" ${task} --no-daemon "-Dorg.gradle.java.home=${jdk}"`,
  { cwd: ANDROID, stdio: 'inherit', env: { ...process.env, ANDROID_HOME: sdk, JAVA_HOME: jdk } });

/* ---- say exactly what was produced, or fail ---- */
const dir = path.join(ANDROID, 'app', 'build', 'outputs', 'apk', release ? 'release' : 'debug');
const apks = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.apk')) : [];
if (!apks.length) throw new Error('the build reported success but produced no APK in ' + dir);
for (const f of apks) {
  const p = path.join(dir, f);
  console.log('APK  ' + p + '  ' + (fs.statSync(p).size / 1024 / 1024).toFixed(2) + ' MB');
}
