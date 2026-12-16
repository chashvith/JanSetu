from io import BytesIO
import math

from PIL import Image, ImageOps, UnidentifiedImageError


_BLUR_VARIANCE_THRESHOLD = 100.0
_MAX_ANALYSIS_SIZE = 512


def is_blurry_image(content: bytes) -> bool:
    try:
        with Image.open(BytesIO(content)) as source:
            image = ImageOps.exif_transpose(source).convert("L")
            image.thumbnail((_MAX_ANALYSIS_SIZE, _MAX_ANALYSIS_SIZE))
            pixels = list(image.tobytes())
            width, height = image.size
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise ValueError("Uploaded file is not a valid supported image") from error

    if width < 3 or height < 3:
        return True

    laplacian_values = [
        4 * pixels[y * width + x]
        - pixels[(y - 1) * width + x]
        - pixels[(y + 1) * width + x]
        - pixels[y * width + x - 1]
        - pixels[y * width + x + 1]
        for y in range(1, height - 1)
        for x in range(1, width - 1)
    ]
    mean = sum(laplacian_values) / len(laplacian_values)
    variance = sum((value - mean) ** 2 for value in laplacian_values) / len(laplacian_values)
    return not math.isfinite(variance) or variance < _BLUR_VARIANCE_THRESHOLD
