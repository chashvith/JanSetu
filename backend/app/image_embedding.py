from io import BytesIO
import math
from threading import Lock

from fastembed import ImageEmbedding, TextEmbedding
from onnxruntime.capi.onnxruntime_pybind11_state import Fail, RuntimeException
from PIL import Image, ImageOps, UnidentifiedImageError


IMAGE_EMBEDDING_MODEL = "Qdrant/clip-ViT-B-32-vision"
MIN_IMAGE_EMBEDDING_SIMILARITY = 0.90


class ImageEmbeddingUnavailable(RuntimeError):
    pass


_model: ImageEmbedding | None = None
_text_model: TextEmbedding | None = None
_model_lock = Lock()
_photo_prompt_embeddings: dict[str, list[float]] | None = None
_photo_prompt_lock = Lock()
_PHOTO_PROMPTS = {
    "road": "A civic problem photo showing a pothole, damaged road, cracked pavement, or broken sidewalk.",
    "garbage": "A civic problem photo showing litter, dumped rubbish, or an overflowing garbage bin.",
    "water": "A civic problem photo showing a water leak, broken pipe, or water supply problem.",
    "streetlight": "A civic problem photo showing a broken streetlight or damaged public lighting.",
    "drainage": "A civic problem photo showing a blocked drain, open drain, or street flooding.",
    "unrelated": (
        "A photo unrelated to civic infrastructure, such as a pet, food, selfie, "
        "indoor scene, document, or everyday object."
    ),
}


def _get_model() -> ImageEmbedding:
    global _model
    with _model_lock:
        if _model is None:
            try:
                _model = ImageEmbedding(model_name=IMAGE_EMBEDDING_MODEL, cuda=False)
            except (OSError, RuntimeError, ValueError, Fail, RuntimeException) as error:
                raise ImageEmbeddingUnavailable(
                    "The local image model could not be loaded."
                ) from error
    return _model


def _get_text_model() -> TextEmbedding:
    global _text_model
    with _model_lock:
        if _text_model is None:
            try:
                _text_model = TextEmbedding(
                    model_name="Qdrant/clip-ViT-B-32-text",
                    cuda=False,
                )
            except (OSError, RuntimeError, ValueError, Fail, RuntimeException) as error:
                raise ImageEmbeddingUnavailable(
                    "The local image relevance model could not be loaded."
                ) from error
    return _text_model


def compute_image_embedding(content: bytes) -> list[float]:
    try:
        with Image.open(BytesIO(content)) as source:
            image = ImageOps.exif_transpose(source).convert("RGBA")
            background = Image.new("RGBA", image.size, "white")
            image = Image.alpha_composite(background, image).convert("RGB")
            image.load()
            embeddings = iter(_get_model().embed([image]))
            try:
                raw_embedding = next(embeddings)
            except StopIteration as error:
                raise ImageEmbeddingUnavailable(
                    "The local image model returned no embedding."
                ) from error
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise ValueError("Uploaded file is not a valid supported image") from error
    except ImageEmbeddingUnavailable:
        raise
    except (RuntimeError, ValueError, Fail, RuntimeException) as error:
        raise ImageEmbeddingUnavailable(
            "The local image model could not analyze this photo."
        ) from error

    vector = [float(value) for value in raw_embedding]
    norm = math.sqrt(sum(value * value for value in vector))
    if not vector or not math.isfinite(norm) or norm == 0:
        raise ImageEmbeddingUnavailable("The local image model returned an invalid embedding.")
    return [value / norm for value in vector]


def is_image_relevant(image_embedding: list[float], issue_type: str) -> bool:
    similarities = {
        prompt_type: cosine_similarity(image_embedding, prompt_embedding)
        for prompt_type, prompt_embedding in _get_photo_prompt_embeddings().items()
    }
    best_match = max(similarities, key=similarities.__getitem__)
    return best_match != "unrelated" if issue_type == "other" else best_match == issue_type


def _get_photo_prompt_embeddings() -> dict[str, list[float]]:
    global _photo_prompt_embeddings
    with _photo_prompt_lock:
        if _photo_prompt_embeddings is None:
            try:
                prompt_types = list(_PHOTO_PROMPTS)
                raw_embeddings = iter(
                    _get_text_model().embed(list(_PHOTO_PROMPTS.values()))
                )
                embeddings = {
                    prompt_type: [float(value) for value in next(raw_embeddings)]
                    for prompt_type in prompt_types
                }
            except StopIteration as error:
                raise ImageEmbeddingUnavailable(
                    "The local image relevance model returned incomplete results."
                ) from error
            except ImageEmbeddingUnavailable:
                raise
            except (RuntimeError, ValueError, Fail, RuntimeException) as error:
                raise ImageEmbeddingUnavailable(
                    "The local image relevance model could not analyze this photo."
                ) from error
            _photo_prompt_embeddings = embeddings
        return _photo_prompt_embeddings


def cosine_similarity(first: list[float], second: list[float]) -> float:
    if len(first) != len(second) or not first:
        return 0
    first_norm = math.sqrt(sum(value * value for value in first))
    second_norm = math.sqrt(sum(value * value for value in second))
    if first_norm == 0 or second_norm == 0:
        return 0
    score = sum(a * b for a, b in zip(first, second)) / (first_norm * second_norm)
    return min(1.0, max(-1.0, score))
