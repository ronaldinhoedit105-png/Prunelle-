package com.prunelle.app.liaoffline;

import android.app.ActivityManager;
import android.content.ComponentCallbacks2;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.StatFs;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "LiaOffline")
public class LiaOfflinePlugin extends Plugin implements ComponentCallbacks2 {

    private static final boolean NATIVE_LLAMA_LOADED;

    static {
        boolean loaded = false;
        try {
            System.loadLibrary("lia_llama");
            loaded = true;
        } catch (Throwable ignored) {
            loaded = false;
        }
        NATIVE_LLAMA_LOADED = loaded;
    }

    private final ExecutorService inferenceExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService downloadExecutor = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, AtomicBoolean> downloadCancelFlags = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, AtomicBoolean> generationCancelFlags = new ConcurrentHashMap<>();

    private long nativeHandle = 0L;
    private String loadedModelId = null;

    private TextToSpeech tts = null;
    private boolean ttsReady = false;
    private final Object ttsLock = new Object();

    // Native JNI declarations implemented in android/app/src/main/cpp/lia_llama_jni.cpp
    private native long nativeLoadModel(String modelPath, int nCtx, int nThreads);
    private native void nativeUnloadModel(long handle);
    private native String nativeGenerateReply(
            long handle,
            String promptChatMl,
            int maxTokens,
            float temperature,
            float topP,
            String requestId
    );
    private native void nativeAbortGeneration(long handle);

    // Invoked directly from JNI C++ on each sampled UTF-8 token
    @SuppressWarnings("unused")
    protected void onNativeToken(String requestId, String token) {
        JSObject ev = new JSObject();
        ev.put("requestId", requestId);
        ev.put("token", token);
        notifyListeners("liaToken", ev);
    }

    @Override
    public void load() {
        super.load();
        getContext().registerComponentCallbacks(this);
        initTts();
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        try {
            getContext().unregisterComponentCallbacks(this);
        } catch (Exception ignored) {}
        unloadNativeSync();
        synchronized (ttsLock) {
            if (tts != null) {
                tts.stop();
                tts.shutdown();
                tts = null;
                ttsReady = false;
            }
        }
        inferenceExecutor.shutdownNow();
        downloadExecutor.shutdownNow();
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // Release TTS queue when backgrounded
        synchronized (ttsLock) {
            if (tts != null && ttsReady) {
                tts.stop();
            }
        }
    }

    @Override
    public void onTrimMemory(int level) {
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW ||
                level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND) {
            inferenceExecutor.execute(this::unloadNativeSync);
        }
    }

    @Override
    public void onConfigurationChanged(android.content.res.Configuration newConfig) {}

    @Override
    public void onLowMemory() {
        inferenceExecutor.execute(this::unloadNativeSync);
    }

    private void initTts() {
        synchronized (ttsLock) {
            if (tts != null) return;
            tts = new TextToSpeech(getContext().getApplicationContext(), status -> {
                synchronized (ttsLock) {
                    if (status == TextToSpeech.SUCCESS && tts != null) {
                        int res = tts.setLanguage(Locale.FRENCH);
                        ttsReady = (res != TextToSpeech.LANG_MISSING_DATA &&
                                res != TextToSpeech.LANG_NOT_SUPPORTED);
                    } else {
                        ttsReady = false;
                    }
                }
            });
        }
    }

    private File getModelsDir() {
        File dir = new File(getContext().getFilesDir(), "lia_models");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private void unloadNativeSync() {
        if (NATIVE_LLAMA_LOADED && nativeHandle != 0L) {
            try {
                nativeUnloadModel(nativeHandle);
            } catch (Throwable ignored) {}
            nativeHandle = 0L;
            loadedModelId = null;
        }
    }

    @PluginMethod
    public void getDeviceCapabilities(PluginCall call) {
        Context ctx = getContext();
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        if (am != null) {
            am.getMemoryInfo(mi);
        }

        StatFs stat = new StatFs(getModelsDir().getAbsolutePath());
        long freeMb = stat.getAvailableBytes() / (1024L * 1024L);
        long totalMb = stat.getTotalBytes() / (1024L * 1024L);

        JSObject voiceInfo = inspectOfflineVoice();

        JSObject ret = new JSObject();
        ret.put("platform", "android");
        ret.put("isNativeAndroid", true);
        ret.put("nativeLlamaCompiled", NATIVE_LLAMA_LOADED);
        ret.put("totalRamMb", Math.round(mi.totalMem / (1024.0 * 1024.0)));
        ret.put("availableRamMb", Math.round(mi.availMem / (1024.0 * 1024.0)));
        ret.put("lowMemoryThresholdMb", Math.round(mi.threshold / (1024.0 * 1024.0)));
        ret.put("cpuCores", Runtime.getRuntime().availableProcessors());
        ret.put("storageFreeMb", freeMb);
        ret.put("storageTotalMb", totalMb);
        ret.put("offlineTtsAvailable", voiceInfo.optBoolean("offlineTtsAvailable", false));
        ret.put("offlineTtsVoicesCount", voiceInfo.optInt("offlineTtsVoicesCount", 0));
        ret.put("frenchVoicePackInstalled", voiceInfo.optBoolean("frenchVoicePackInstalled", false));
        ret.put("offlineSttAvailable", voiceInfo.optBoolean("offlineSttAvailable", false));
        call.resolve(ret);
    }

    @PluginMethod
    public void getModelStates(PluginCall call) {
        File dir = getModelsDir();
        JSObject states = new JSObject();
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                String name = f.getName();
                if (name.endsWith(".gguf")) {
                    String modelId = name.substring(0, name.length() - 5);
                    JSObject st = new JSObject();
                    st.put("modelId", modelId);
                    st.put("status", modelId.equals(loadedModelId) && nativeHandle != 0L ? "ready" : "downloaded");
                    st.put("downloadedBytes", f.length());
                    st.put("progressPct", 100);
                    st.put("localPathOrKey", f.getAbsolutePath());
                    states.put(modelId, st);
                } else if (name.endsWith(".gguf.part")) {
                    String modelId = name.substring(0, name.length() - 10);
                    if (!states.has(modelId)) {
                        JSObject st = new JSObject();
                        st.put("modelId", modelId);
                        st.put("status", "paused");
                        st.put("downloadedBytes", f.length());
                        st.put("localPathOrKey", f.getAbsolutePath());
                        states.put(modelId, st);
                    }
                }
            }
        }
        JSObject wrapper = new JSObject();
        wrapper.put("states", states);
        call.resolve(wrapper);
    }

    @PluginMethod
    public void downloadModel(PluginCall call) {
        String modelId = call.getString("modelId", "");
        String urlStr = call.getString("url", "");
        String expectedSha = call.getString("expectedSha256", "");
        long expectedSize = call.getLong("expectedSize", 0L);

        if (modelId == null || modelId.isEmpty() || urlStr == null || !urlStr.startsWith("https://")) {
            call.reject("Paramètres de téléchargement invalides.");
            return;
        }

        AtomicBoolean cancelFlag = new AtomicBoolean(false);
        downloadCancelFlags.put(modelId, cancelFlag);

        downloadExecutor.execute(() -> {
            File targetFile = new File(getModelsDir(), modelId + ".gguf");
            File partFile = new File(getModelsDir(), modelId + ".gguf.part");
            HttpURLConnection conn = null;
            try {
                long existingLen = partFile.exists() ? partFile.length() : 0L;
                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                if (existingLen > 0L) {
                    conn.setRequestProperty("Range", "bytes=" + existingLen + "-");
                }
                int code = conn.getResponseCode();
                boolean append = (code == 206);
                if (code != 200 && code != 206) {
                    call.reject("Erreur HTTP " + code + " pendant le téléchargement du modèle.");
                    return;
                }

                long contentLen = conn.getContentLengthLong();
                long totalBytes = append
                        ? existingLen + Math.max(0L, contentLen)
                        : (contentLen > 0 ? contentLen : expectedSize);

                try (InputStream in = new BufferedInputStream(conn.getInputStream(), 65536);
                     FileOutputStream out = new FileOutputStream(partFile, append)) {
                    byte[] buf = new byte[65536];
                    long downloaded = append ? existingLen : 0L;
                    long lastEmitMs = System.currentTimeMillis();
                    long lastEmitBytes = downloaded;
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        if (cancelFlag.get()) {
                            call.reject("Téléchargement mis en pause.");
                            return;
                        }
                        out.write(buf, 0, read);
                        downloaded += read;

                        long now = System.currentTimeMillis();
                        if (now - lastEmitMs >= 350L) {
                            long dt = Math.max(1L, now - lastEmitMs);
                            long speedBps = ((downloaded - lastEmitBytes) * 1000L) / dt;
                            lastEmitMs = now;
                            lastEmitBytes = downloaded;
                            JSObject ev = new JSObject();
                            ev.put("modelId", modelId);
                            ev.put("downloadedBytes", downloaded);
                            ev.put("totalBytes", totalBytes);
                            ev.put("speedBps", speedBps);
                            notifyListeners("liaDownloadProgress", ev);
                        }
                    }
                    out.flush();
                }

                // Verify GGUF magic header + SHA-256 checksum before activating
                String computedSha = computeFileSha256(partFile);
                if (expectedSha != null && !expectedSha.isEmpty() && !expectedSha.equalsIgnoreCase(computedSha)) {
                    //noinspection ResultOfMethodCallIgnored
                    partFile.delete();
                    call.reject("Somme SHA-256 invalide : fichier corrompu.");
                    return;
                }
                if (targetFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    targetFile.delete();
                }
                if (!partFile.renameTo(targetFile)) {
                    call.reject("Impossible de finaliser le fichier GGUF.");
                    return;
                }

                JSObject res = new JSObject();
                res.put("modelId", modelId);
                res.put("status", "downloaded");
                res.put("downloadedBytes", targetFile.length());
                res.put("totalBytes", targetFile.length());
                res.put("progressPct", 100);
                res.put("verifiedSha256", computedSha);
                res.put("localPathOrKey", targetFile.getAbsolutePath());
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Erreur téléchargement: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
                downloadCancelFlags.remove(modelId);
            }
        });
    }

    @PluginMethod
    public void pauseDownload(PluginCall call) {
        String modelId = call.getString("modelId", "");
        AtomicBoolean flag = downloadCancelFlags.get(modelId);
        if (flag != null) flag.set(true);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void deleteModel(PluginCall call) {
        String modelId = call.getString("modelId", "");
        if (modelId != null && modelId.equals(loadedModelId)) {
            unloadNativeSync();
        }
        File target = new File(getModelsDir(), modelId + ".gguf");
        File part = new File(getModelsDir(), modelId + ".gguf.part");
        //noinspection ResultOfMethodCallIgnored
        if (target.exists()) target.delete();
        //noinspection ResultOfMethodCallIgnored
        if (part.exists()) part.delete();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void verifyModel(PluginCall call) {
        String modelId = call.getString("modelId", "");
        String expectedSha = call.getString("expectedSha256", "");
        downloadExecutor.execute(() -> {
            File target = new File(getModelsDir(), modelId + ".gguf");
            if (!target.exists()) {
                JSObject ret = new JSObject();
                ret.put("valid", false);
                ret.put("sha256", "");
                ret.put("sizeBytes", 0);
                ret.put("error", "Fichier introuvable.");
                call.resolve(ret);
                return;
            }
            try (FileInputStream fis = new FileInputStream(target)) {
                byte[] head = new byte[4];
                int n = fis.read(head);
                if (n < 4 || !new String(head, StandardCharsets.US_ASCII).equals("GGUF")) {
                    JSObject ret = new JSObject();
                    ret.put("valid", false);
                    ret.put("sha256", "");
                    ret.put("sizeBytes", target.length());
                    ret.put("error", "En-tête binaire GGUF invalide.");
                    call.resolve(ret);
                    return;
                }
            } catch (Exception e) {
                call.reject(e.getMessage());
                return;
            }
            try {
                String sha = computeFileSha256(target);
                boolean ok = expectedSha == null || expectedSha.isEmpty() || expectedSha.equalsIgnoreCase(sha);
                JSObject ret = new JSObject();
                ret.put("valid", ok);
                ret.put("sha256", sha);
                ret.put("sizeBytes", target.length());
                if (!ok) ret.put("error", "Somme SHA-256 non conforme.");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void loadModel(PluginCall call) {
        if (!NATIVE_LLAMA_LOADED) {
            call.reject("Bibliothèque native liblia_llama.so non compilée. Consultez android/app/src/main/cpp/README_NDK_LLAMA.md.");
            return;
        }
        String modelId = call.getString("modelId", "");
        int nCtx = call.getInt("nCtx", 2048);
        int nThreads = call.getInt("nThreads", 4);
        inferenceExecutor.execute(() -> {
            File target = new File(getModelsDir(), modelId + ".gguf");
            if (!target.exists()) {
                call.reject("Modèle GGUF non téléchargé sur l'appareil.");
                return;
            }
            unloadNativeSync();
            long h = nativeLoadModel(target.getAbsolutePath(), nCtx, Math.max(1, Math.min(4, nThreads)));
            if (h == 0L) {
                call.reject("Échec d'allocation RAM ou de lecture GGUF pour " + modelId);
                return;
            }
            nativeHandle = h;
            loadedModelId = modelId;
            JSObject ret = new JSObject();
            ret.put("loaded", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void unloadModel(PluginCall call) {
        inferenceExecutor.execute(() -> {
            unloadNativeSync();
            JSObject ret = new JSObject();
            ret.put("unloaded", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void generateReply(PluginCall call) {
        if (!NATIVE_LLAMA_LOADED || nativeHandle == 0L) {
            call.reject("Aucun modèle GGUF natif chargé.");
            return;
        }
        String requestId = call.getString("requestId", String.valueOf(System.currentTimeMillis()));
        int maxTokens = call.getInt("maxTokens", 320);
        double temperature = call.getDouble("temperature", 0.65);
        double topP = call.getDouble("topP", 0.9);
        JSONArray messages = call.getArray("messages");

        StringBuilder chatMl = new StringBuilder();
        if (messages != null) {
            for (int i = 0; i < messages.length(); i++) {
                JSONObject m = messages.optJSONObject(i);
                if (m == null) continue;
                String role = m.optString("role", "user");
                String content = m.optString("content", "");
                chatMl.append("<|im_start|>").append(role).append("\n")
                        .append(content).append("<|im_end|>\n");
            }
        }
        chatMl.append("<|im_start|>assistant\n");

        AtomicBoolean cancelFlag = new AtomicBoolean(false);
        generationCancelFlags.put(requestId, cancelFlag);

        inferenceExecutor.execute(() -> {
            long start = System.currentTimeMillis();
            try {
                if (cancelFlag.get()) {
                    call.reject("Génération annulée.");
                    return;
                }
                String reply = nativeGenerateReply(
                        nativeHandle,
                        chatMl.toString(),
                        maxTokens,
                        (float) temperature,
                        (float) topP,
                        requestId
                );
                long elapsed = Math.max(1L, System.currentTimeMillis() - start);
                JSObject ret = new JSObject();
                ret.put("reply", reply != null ? reply : "");
                ret.put("tokensGenerated", Math.max(1, reply != null ? reply.split("\\s+").length : 0));
                ret.put("elapsedMs", elapsed);
                call.resolve(ret);
            } catch (Throwable t) {
                call.reject("Erreur d'inférence native: " + t.getMessage());
            } finally {
                generationCancelFlags.remove(requestId);
            }
        });
    }

    @PluginMethod
    public void abortGeneration(PluginCall call) {
        String reqId = call.getString("requestId", "");
        AtomicBoolean f = generationCancelFlags.get(reqId);
        if (f != null) f.set(true);
        if (NATIVE_LLAMA_LOADED && nativeHandle != 0L) {
            nativeAbortGeneration(nativeHandle);
        }
        JSObject ret = new JSObject();
        ret.put("aborted", true);
        call.resolve(ret);
    }

    private JSObject inspectOfflineVoice() {
        JSObject ret = new JSObject();
        int frCount = 0;
        boolean hasOfflineFr = false;
        synchronized (ttsLock) {
            if (tts != null && ttsReady) {
                Set<Voice> voices = tts.getVoices();
                if (voices != null) {
                    for (Voice v : voices) {
                        if (v.getLocale() != null && "fr".equalsIgnoreCase(v.getLocale().getLanguage())) {
                            frCount++;
                            if (!v.isNetworkConnectionRequired()) {
                                hasOfflineFr = true;
                            }
                        }
                    }
                }
            }
        }
        boolean sttOk = SpeechRecognizer.isRecognitionAvailable(getContext());
        ret.put("offlineTtsAvailable", ttsReady && frCount > 0);
        ret.put("offlineTtsVoicesCount", frCount);
        ret.put("frenchVoicePackInstalled", hasOfflineFr);
        ret.put("offlineSttAvailable", sttOk);
        return ret;
    }

    @PluginMethod
    public void checkOfflineVoice(PluginCall call) {
        call.resolve(inspectOfflineVoice());
    }

    @PluginMethod
    public void speakOffline(PluginCall call) {
        String text = call.getString("text", "");
        double rate = call.getDouble("rate", 1.0);
        double pitch = call.getDouble("pitch", 1.02);

        if (text == null || text.trim().isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("spoken", false);
            ret.put("offlineUsed", true);
            call.resolve(ret);
            return;
        }

        synchronized (ttsLock) {
            if (tts == null || !ttsReady) {
                JSObject ret = new JSObject();
                ret.put("spoken", false);
                ret.put("offlineUsed", false);
                call.resolve(ret);
                return;
            }
            // Prefer French offline voice when available
            Set<Voice> voices = tts.getVoices();
            if (voices != null) {
                for (Voice v : voices) {
                    if (v.getLocale() != null &&
                            "fr".equalsIgnoreCase(v.getLocale().getLanguage()) &&
                            !v.isNetworkConnectionRequired()) {
                        tts.setVoice(v);
                        break;
                    }
                }
            }
            tts.setSpeechRate((float) rate);
            tts.setPitch((float) pitch);
            String utteranceId = "lia_" + System.currentTimeMillis();
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String s) {}

                @Override
                public void onDone(String s) {
                    JSObject ret = new JSObject();
                    ret.put("spoken", true);
                    ret.put("offlineUsed", true);
                    call.resolve(ret);
                }

                @Override
                public void onError(String s) {
                    JSObject ret = new JSObject();
                    ret.put("spoken", false);
                    ret.put("offlineUsed", true);
                    call.resolve(ret);
                }
            });
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId);
        }
    }

    @PluginMethod
    public void stopSpeaking(PluginCall call) {
        synchronized (ttsLock) {
            if (tts != null) {
                tts.stop();
            }
        }
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void listenOffline(PluginCall call) {
        String locale = call.getString("locale", "fr-FR");
        boolean preferOffline = call.getBoolean("preferOffline", true);
        new Handler(Looper.getMainLooper()).post(() -> {
            if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                call.reject("Reconnaissance vocale Android indisponible.");
                return;
            }
            SpeechRecognizer sr = SpeechRecognizer.createSpeechRecognizer(getContext());
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale);
            intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, preferOffline);
            sr.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle params) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float rmsdB) {}
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onPartialResults(Bundle partialResults) {}
                @Override public void onEvent(int eventType, Bundle params) {}

                @Override
                public void onError(int error) {
                    sr.destroy();
                    call.reject("Dictée hors ligne échouée (code " + error + "). Vérifiez le pack vocal Français.");
                }

                @Override
                public void onResults(Bundle results) {
                    ArrayList<String> list = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    String txt = (list != null && !list.isEmpty()) ? list.get(0) : "";
                    sr.destroy();
                    JSObject ret = new JSObject();
                    ret.put("transcript", txt);
                    ret.put("offlineUsed", preferOffline);
                    call.resolve(ret);
                }
            });
            sr.startListening(intent);
        });
    }

    @PluginMethod
    public void openTtsSettings(PluginCall call) {
        try {
            Intent intent = new Intent("com.android.settings.TTS_SETTINGS");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            try {
                Intent installIntent = new Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA);
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(installIntent);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                call.resolve(ret);
            } catch (Exception ignored) {
                JSObject ret = new JSObject();
                ret.put("opened", false);
                call.resolve(ret);
            }
        }
    }

    private static String computeFileSha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new BufferedInputStream(new FileInputStream(file), 65536)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) {
                digest.update(buf, 0, n);
            }
        }
        byte[] hash = digest.digest();
        StringBuilder sb = new StringBuilder(hash.length * 2);
        for (byte b : hash) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }
}
