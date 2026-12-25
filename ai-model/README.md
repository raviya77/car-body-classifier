# Car Body Type Classifier — AI Model & API

This module handles the machine learning pipeline and inference API for the **Car Body Type Classifier** web application. It uses transfer learning with **MobileNetV3-Large** (pretrained on ImageNet) to classify car images into 7 body types.

## Dataset

* **Source:** `Cars_Body_Type` dataset (Kaggle)
* **Classes (7):** `Convertible`, `Coupe`, `Hatchback`, `Pick-Up`, `SUV`, `Sedan`, `VAN`
* **Expected folder structure:**
  ```text
  ai-model/
  ├── data/
  │   ├── train/    # 7 class subfolders
  │   └── valid/    # 7 class subfolders
  ├── data_preprocessing.py
  ├── train.py
  ├── app.py
  ├── classes.json
  ├── best_car_model.pth
  └── requirements.txt
