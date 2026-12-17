"""Convert FastAPI-uploaded 2D prediction label maps into Analyze labels.

The remote GPU inference service reports its prediction as a NumPy array
object. Only 2D label maps are accepted; 3D volume predictions are no longer
supported and are reported as an unavailable overlay.
"""

import io
from typing import Any

import numpy as np
from PIL import Image

from core.config import settings

UploadedPrediction = tuple[Image.Image | None, dict[str, Any], list[dict[str, Any]]]

VOLUME_PREDICTION_UNSUPPORTED = (
    "3D volume predictions are not supported; the prediction must be a 2D label map"
)


def _uploaded_output_object_key(record: Any, kind: str) -> str | None:
    if isinstance(record, dict) and str(record.get("kind") or "") == kind:
        return str(record.get("object_key") or "") or None
    if isinstance(record, str) and f"/{kind}." in record:
        return (
            record.rsplit("/", 1)[-1]
            if not record.startswith("s3://")
            else "/".join(record.split("/", 3)[3:])
        )
    return None


def _prediction_label_map(array: np.ndarray) -> np.ndarray | None:
    """Return a 2D label map, or None when the array is not a 2D prediction."""
    if array.ndim == 2:
        return array
    if array.ndim == 3 and array.shape[-1] == 1:
        return array[:, :, 0]
    return None


def _unavailable(reason: str, prediction_key: str | None = None):
    return (
        None,
        {
            "gpu_prediction_overlay": False,
            **({"gpu_prediction_object_key": prediction_key} if prediction_key else {}),
            "gpu_prediction_overlay_reason": reason,
        },
        [],
    )


def _image_prediction(
    prediction_array: np.ndarray,
    label_map: np.ndarray,
    prediction_key: str,
    target_size: tuple[int, int],
) -> UploadedPrediction:
    labels_array = np.asarray(label_map)
    labels_array = np.where(labels_array > 0, labels_array, 0)
    if labels_array.max(initial=0) > 255:
        labels_array = np.where(labels_array > 0, 255, 0)
    labels = Image.fromarray(labels_array.astype(np.uint8), mode="L")
    if labels.size != target_size:
        labels = labels.resize(target_size, resample=Image.Resampling.NEAREST)
    class_values, counts = np.unique(labels_array, return_counts=True)
    class_counts = {
        str(int(value)): int(count)
        for value, count in zip(class_values, counts, strict=False)
        if int(value) != 0
    }
    return (
        labels,
        {
            "gpu_prediction_overlay": True,
            "gpu_prediction_overlay_type": "image",
            "gpu_prediction_object_key": prediction_key,
            "gpu_prediction_shape": list(prediction_array.shape),
            "gpu_prediction_slice_shape": list(labels_array.shape),
            "gpu_prediction_class_counts": class_counts,
        },
        [],
    )


def labels_from_uploaded_prediction(
    result,
    target_size: tuple[int, int],
) -> UploadedPrediction:
    """Download the reported 2D prediction object and build Analyze labels."""
    metrics = result.metrics if isinstance(result.metrics, dict) else {}
    uploaded_outputs = (
        metrics.get("uploaded_outputs")
        if isinstance(metrics.get("uploaded_outputs"), list)
        else []
    )
    prediction_key = next(
        (
            _uploaded_output_object_key(record, "prediction")
            for record in uploaded_outputs
        ),
        None,
    )
    if not prediction_key:
        return _unavailable("No prediction output object was reported.")

    from utils import boto3_client as object_storage

    if not object_storage.boto3_client:
        return _unavailable("Object storage client is unavailable.")

    buffer = io.BytesIO()
    try:
        object_storage.boto3_client.download_fileobj(
            settings.S3_BUCKET, prediction_key, buffer
        )
        buffer.seek(0)
        prediction_array = np.asarray(np.load(buffer, allow_pickle=False))
        label_map = _prediction_label_map(prediction_array)
        if label_map is None:
            return _unavailable(
                f"{VOLUME_PREDICTION_UNSUPPORTED} (got shape "
                f"{tuple(prediction_array.shape)})",
                prediction_key,
            )
        return _image_prediction(
            prediction_array, label_map, prediction_key, target_size
        )
    except Exception as exc:
        return _unavailable(str(exc), prediction_key)
