from io import BytesIO
import math
from statistics import median

from PIL import Image, ImageOps, UnidentifiedImageError


_IMAGE_SIZE = 32
_HASH_SIZE = 8
MAX_IMAGE_PIXELS = 20_000_000
MAX_HASH_DISTANCE = 10


def perceptual_hash(content: bytes) -> str:
    try:
        with Image.open(BytesIO(content)) as source:
            width, height = source.size
            if width <= 0 or height <= 0 or width * height > MAX_IMAGE_PIXELS:
                raise ValueError("Image dimensions are too large to analyze")
            image = ImageOps.exif_transpose(source).convert("RGBA")
            background = Image.new("RGBA", image.size, "white")
            image = Image.alpha_composite(background, image).convert("L")
            image = image.resize((_IMAGE_SIZE, _IMAGE_SIZE), Image.Resampling.LANCZOS)
            pixels = list(image.tobytes())
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise ValueError("Uploaded file is not a valid supported image") from error

    cosine = [
        [
            math.cos((2 * position + 1) * frequency * math.pi / (2 * _IMAGE_SIZE))
            for position in range(_IMAGE_SIZE)
        ]
        for frequency in range(_HASH_SIZE)
    ]
    coefficients = []
    for vertical_frequency in range(_HASH_SIZE):
        for horizontal_frequency in range(_HASH_SIZE):
            total = sum(
                pixels[y * _IMAGE_SIZE + x]
                * cosine[horizontal_frequency][x]
                * cosine[vertical_frequency][y]
                for y in range(_IMAGE_SIZE)
                for x in range(_IMAGE_SIZE)
            )
            horizontal_scale = 1 / math.sqrt(2) if horizontal_frequency == 0 else 1
            vertical_scale = 1 / math.sqrt(2) if vertical_frequency == 0 else 1
            coefficients.append(total * horizontal_scale * vertical_scale / 4)

    ac_coefficients = coefficients[1:]
    threshold = median(ac_coefficients)
    bits = [coefficient > threshold for coefficient in ac_coefficients]
    bits.append(sum(pixels) / len(pixels) >= 128)

    value = 0
    for bit in bits:
        value = (value << 1) | bit
    return f"{value:016x}"


def hash_distance(first: str, second: str) -> int:
    return (int(first, 16) ^ int(second, 16)).bit_count()


def visual_similarity_score(distance: int) -> int:
    return round((64 - distance) * 100 / 64)
