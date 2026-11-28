# Compilation native Android (arm64-v8a) pour LIA PRUNELLE OFFLINE

Le plugin Capacitor Java (`LiaOfflinePlugin.java`) et le pont C++/JNI (`lia_llama_jni.cpp`) sont déjà configurés dans ce projet.

Pour activer l'accélération C++ native `llama.cpp` lors de la génération de l'APK dans Android Studio (recommandé pour Samsung Galaxy A32 4G · MediaTek Helio G80 ARM64) :

1. Clonez `llama.cpp` dans `android/app/src/main/cpp/llama.cpp` :
   ```bash
   git clone --depth 1 https://github.com/ggerganov/llama.cpp android/app/src/main/cpp/llama.cpp
   ```
2. Vérifiez qu'Android NDK (r26+) et CMake (3.22.1+) sont installés dans **Android Studio → SDK Manager → SDK Tools**.
3. Lancez :
   ```bash
   npm run build
   npx cap sync android
   cd android && ./gradlew assembleRelease
   ```

Tant que `android/app/src/main/cpp/llama.cpp` n'est pas présent, Gradle ignore la compilation C++ sans erreur et Prunelle bascule automatiquement sur le moteur WebAssembly `@wllama/wllama` (`OPFS`).
