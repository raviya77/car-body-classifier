import io
import json
from pathlib import Path

import torch
import torch.nn as nn
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, ImageOps
from torchvision import models, transforms

# --- Configuration ---
BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "ai_model_trained" / "best_car_model_finetuned.pth"
CLASSES_PATH = BASE_DIR / "classes.json"
CONFIDENCE_THRESHOLD = 0.4

# Fallback class list matching Cars_Body_Type folder names (alphabetical)
DEFAULT_CLASSES = [
    "Convertible",
    "Coupe",
    "Hatchback",
    "Pick-Up",
    "SUV",
    "Sedan",
    "VAN",
]

if CLASSES_PATH.exists():
    with open(CLASSES_PATH, "r", encoding="utf-8") as f:
        CLASS_NAMES = json.load(f)
else:
    CLASS_NAMES = DEFAULT_CLASSES

# --- Load Model ---
device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

model = models.mobilenet_v3_large(weights=None)
in_features = model.classifier[-1].in_features
model.classifier[-1] = nn.Linear(in_features, len(CLASS_NAMES))

model.load_state_dict(torch.load(MODEL_PATH, map_location=device))
model.to(device)
model.eval()

# Matches val_transform from data_preprocessing.py
val_transform = transforms.Compose([
    transforms.Resize((224, 224)),
    transforms.ToTensor(),
    transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
])

# --- FastAPI App ---
app = FastAPI(title="Car Body Classifier API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def health_check():
    return {"status": "ok", "classes": CLASS_NAMES}


@app.post("/predict")
async def predict_car(image: UploadFile = File(...)):
    if not image.content_type or not image.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Please upload a valid image file.")

    try:
        image_bytes = await image.read()
        img = Image.open(io.BytesIO(image_bytes))
        img = ImageOps.exif_transpose(img).convert("RGB")
    except Exception:
        raise HTTPException(status_code=400, detail="Could not read the uploaded image.")

    input_tensor = val_transform(img).unsqueeze(0).to(device)

    with torch.no_grad():
        outputs = model(input_tensor)
        probs = torch.softmax(outputs, dim=1)[0]

    # Top-3 matches formatted for frontend/classifier.js parseReply()
    top_probs, top_indices = torch.topk(probs, k=min(3, len(CLASS_NAMES)))
    matches = [
        {
            "type": CLASS_NAMES[idx.item()],
            "confidence": round(prob.item(), 4),
        }
        for prob, idx in zip(top_probs, top_indices)
    ]

    best_prob = top_probs[0].item()
    is_unknown = best_prob < CONFIDENCE_THRESHOLD

    return {
        "matches": matches,
        "is_unknown": is_unknown,
    }
