# real embedder (EmbeddingGemma-300m, from the Kaggle run output); source after env.sh
export HYPERION_EMBED_MODEL=/workspace/hyp-live/models/embeddinggemma-300m-unsloth
export HYPERION_EMBED_REVISION=unsloth-bfa3c846
export HYPERION_EMBED_DENSE_FLOOR=0.40  # calibrated 6 Dec: on-topic max cos 0.43-0.69, off-topic <= 0.28 (EmbeddingGemma-300m)
