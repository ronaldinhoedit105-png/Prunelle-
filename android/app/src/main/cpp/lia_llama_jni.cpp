#include <jni.h>
#include <atomic>
#include <cstring>
#include <string>
#include <vector>
#include <android/log.h>
#include "llama.h"

#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, "LiaLlamaJNI", __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, "LiaLlamaJNI", __VA_ARGS__)

struct LiaNativeContext {
    llama_model *model = nullptr;
    llama_context *ctx = nullptr;
    std::atomic<bool> abortRequested{false};
};

extern "C" JNIEXPORT jlong JNICALL
Java_com_prunelle_app_liaoffline_LiaOfflinePlugin_nativeLoadModel(
        JNIEnv *env,
        jobject /* thiz */,
        jstring jModelPath,
        jint nCtx,
        jint nThreads) {
    const char *modelPath = env->GetStringUTFChars(jModelPath, nullptr);
    if (!modelPath) return 0;

    llama_backend_init();

    llama_model_params model_params = llama_model_default_params();
    model_params.n_gpu_layers = 0; // CPU mmap execution for Galaxy A32 Mali stability
    model_params.use_mmap = true;

    llama_model *model = llama_model_load_from_file(modelPath, model_params);
    env->ReleaseStringUTFChars(jModelPath, modelPath);
    if (!model) {
        LOGE("Failed to load GGUF model");
        return 0;
    }

    llama_context_params ctx_params = llama_context_default_params();
    ctx_params.n_ctx = static_cast<uint32_t>(nCtx > 256 ? nCtx : 1024);
    ctx_params.n_batch = 128;
    ctx_params.n_threads = nThreads > 0 ? nThreads : 4;
    ctx_params.n_threads_batch = ctx_params.n_threads;

    llama_context *ctx = llama_init_from_model(model, ctx_params);
    if (!ctx) {
        LOGE("Failed to allocate llama_context");
        llama_model_free(model);
        return 0;
    }

    auto *holder = new LiaNativeContext();
    holder->model = model;
    holder->ctx = ctx;
    LOGI("Loaded GGUF model with n_ctx=%u n_threads=%d", ctx_params.n_ctx, ctx_params.n_threads);
    return reinterpret_cast<jlong>(holder);
}

extern "C" JNIEXPORT void JNICALL
Java_com_prunelle_app_liaoffline_LiaOfflinePlugin_nativeUnloadModel(
        JNIEnv * /* env */,
        jobject /* thiz */,
        jlong handle) {
    if (handle == 0) return;
    auto *holder = reinterpret_cast<LiaNativeContext *>(handle);
    if (holder->ctx) llama_free(holder->ctx);
    if (holder->model) llama_model_free(holder->model);
    delete holder;
    llama_backend_free();
}

extern "C" JNIEXPORT void JNICALL
Java_com_prunelle_app_liaoffline_LiaOfflinePlugin_nativeAbortGeneration(
        JNIEnv * /* env */,
        jobject /* thiz */,
        jlong handle) {
    if (handle == 0) return;
    auto *holder = reinterpret_cast<LiaNativeContext *>(handle);
    holder->abortRequested.store(true);
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_prunelle_app_liaoffline_LiaOfflinePlugin_nativeGenerateReply(
        JNIEnv *env,
        jobject thiz,
        jlong handle,
        jstring jPrompt,
        jint maxTokens,
        jfloat temperature,
        jfloat topP,
        jstring jRequestId) {
    if (handle == 0 || !jPrompt) return env->NewStringUTF("");
    auto *holder = reinterpret_cast<LiaNativeContext *>(handle);
    holder->abortRequested.store(false);

    const char *promptCStr = env->GetStringUTFChars(jPrompt, nullptr);
    std::string prompt(promptCStr ? promptCStr : "");
    env->ReleaseStringUTFChars(jPrompt, promptCStr);

    const llama_vocab *vocab = llama_model_get_vocab(holder->model);
    const int nPromptTokens = -llama_tokenize(vocab, prompt.c_str(), prompt.size(), nullptr, 0, true, true);
    if (nPromptTokens <= 0) {
        return env->NewStringUTF("");
    }
    std::vector<llama_token> promptTokens(nPromptTokens);
    if (llama_tokenize(vocab, prompt.c_str(), prompt.size(), promptTokens.data(), promptTokens.size(), true, true) < 0) {
        return env->NewStringUTF("");
    }

    llama_memory_clear(llama_get_memory(holder->ctx), true);

    auto sparams = llama_sampler_chain_default_params();
    llama_sampler *smpl = llama_sampler_chain_init(sparams);
    llama_sampler_chain_add(smpl, llama_sampler_init_penalties(64, 1.12f, 0.0f, 0.0f));
    llama_sampler_chain_add(smpl, llama_sampler_init_top_p(topP, 1));
    llama_sampler_chain_add(smpl, llama_sampler_init_temp(temperature));
    llama_sampler_chain_add(smpl, llama_sampler_init_dist(LLAMA_DEFAULT_SEED));

    jclass cls = env->GetObjectClass(thiz);
    jmethodID onTokenMethod = env->GetMethodID(cls, "onNativeToken", "(Ljava/lang/String;Ljava/lang/String;)V");

    llama_batch batch = llama_batch_get_one(promptTokens.data(), promptTokens.size());
    if (llama_decode(holder->ctx, batch) != 0) {
        llama_sampler_free(smpl);
        return env->NewStringUTF("");
    }

    std::string assembled;
    int generated = 0;
    const int limit = maxTokens > 16 ? maxTokens : 256;

    while (generated < limit && !holder->abortRequested.load()) {
        llama_token newToken = llama_sampler_sample(smpl, holder->ctx, -1);
        if (llama_vocab_is_eog(vocab, newToken)) {
            break;
        }
        char buf[256];
        int n = llama_token_to_piece(vocab, newToken, buf, sizeof(buf), 0, true);
        if (n > 0) {
            std::string piece(buf, n);
            if (piece.find("<|im_end|>") != std::string::npos) break;
            assembled += piece;
            if (onTokenMethod) {
                jstring jPiece = env->NewStringUTF(piece.c_str());
                env->CallVoidMethod(thiz, onTokenMethod, jRequestId, jPiece);
                env->DeleteLocalRef(jPiece);
            }
        }
        batch = llama_batch_get_one(&newToken, 1);
        if (llama_decode(holder->ctx, batch) != 0) {
            break;
        }
        generated++;
    }

    llama_sampler_free(smpl);
    return env->NewStringUTF(assembled.c_str());
}
