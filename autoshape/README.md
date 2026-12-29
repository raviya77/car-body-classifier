# AutoShape

Identifies a car's body type from a photo: sedan, SUV, hatchback, coupe, pickup, van or convertible.

Plain HTML, CSS and JavaScript. There is no framework and no build step.

## Files

| File | What is in it |
| --- | --- |
| `index.html` | Every screen and dialog |
| `style.css` | All styles. Colors and fonts are at the top |
| `js/app.js` | What the app remembers, what buttons do, what is on screen |
| `js/views.js` | HTML templates for the parts that change |
| `js/data.js` | Facts about the body types |
| `js/classifier.js` | The model connection and the sample results |
| `js/scans.js` | Saved scans and history search |
| `js/photo.js` | Reading and shrinking photos |
| `icons.svg` | Icons and car drawings |
| `manifest.webmanifest`, `app-icons/` | Name, colors and icons of the installed app |
| `js/install.js` | The Install App button |
| `sw.js` | Keeps a copy of the app on the device, so it opens offline |

## Run it

Opening `index.html` by double-click doesn't work, because browsers block JavaScript modules there. Use a small local server (needs Node 22 or newer):

    npm start        # prints a local address, and one to open on your phone
    npm test

The first `npm start` downloads the `serve` tool. Any other static server works too, such as `python -m http.server` or the VS Code Live Server extension. To publish the app, upload this folder to any static web host.

## Install it as an app

AutoShape can be installed from the browser, without an app store. It then has its own icon, opens without the address bar and starts without a connection.

- **It must be on https** (localhost also works). On a plain http address, such as your computer's address opened on a phone, there is no Install App button and nothing works offline.
- **Android, Chrome and Edge:** press Install App on the start screen.
- **iPhone and iPad:** open the Share menu, then tap "Add to Home Screen". The Install App button shows this too.
- The button is hidden when the app is already installed or the browser can't install apps.
- To update the app, publish the new files. Installed copies pick them up the next time they are opened with a connection.
- If you add a file the app needs, also add it to `FILES` in `sw.js`. `npm test` tells you if you forgot one.

## Connect the model

Until a model is connected, every result is made up and marked as a sample.

**If the model runs on a server**, set its address at the top of `js/classifier.js`:

    const MODEL_URL = 'https://your-server/classify'

The app sends a `POST` with the photo as form field `image` (JPEG, longest side up to 1600 px). It expects this JSON back:

    {
      "matches": [
        { "type": "suv", "confidence": 0.74 },
        { "type": "hatchback", "confidence": 0.19 },
        { "type": "van", "confidence": 0.07 }
      ]
    }

- `type` is one of `sedan`, `suv`, `hatchback`, `coupe`, `pickup`, `van`, `convertible`. Capitals and hyphens don't matter, so `pick-up` works.
- `confidence` is from 0 to 1, not 0 to 100.
- Send at least one match. With only one, the app hides "Compare".
- The server must allow requests from the app's address (CORS), and must use https if the app does.
- An error, an unknown type or no answer in 30 seconds shows the "scan failed" screen.

**If the model runs in the browser** (TensorFlow.js, ONNX), change `classify` in `js/classifier.js` to call it, and set `isSample` to `false`.

## Good to know

- "Take Photo" shows a live camera on https and localhost. On a plain http address, such as your computer's address opened on a phone, it opens the phone's camera app instead.
- The AI model and vehicle detector download when the page opens. A banner says the scanner is loading and locks scan buttons until both are ready; if loading fails, the banner offers Retry. Guide and history stay available while loading.
- Several vehicles in one photo can be chosen by tapping a vehicle in the photo. The corner frame moves to it and the model scans only that vehicle. On a result, the frame fits the detected vehicle and another vehicle in the same photo can be tapped to scan it without adding the photo again; older scans without a box fall back to a fixed inset guide, and a photo with no detected vehicle fails with "No car detected" (with a "Scan whole photo anyway" option). Detection retries with a lower confidence threshold before giving up. During detection the frame is only an aiming guide. Frame padding is `FRAME_PADDING` and classifier crop padding is `CROP_MARGIN`, both near the top of `js/classifier.js`.
- Below 60% shows the low-confidence screen, and 80% or more counts as "High Match". Both are in `js/scans.js`.
- "Typical for this type" and the comparison table are general facts from `js/data.js`, not read from the photo.
- Scans, photos and corrections stay in the visitor's browser. Corrections are not sent anywhere yet.
- Offline, the app opens and shows the guide and past scans. A new scan needs a connection once `MODEL_URL` is set.
- On an iPhone, the installed app keeps its own history, separate from Safari.
- Image links only work for sites that let other pages read their images. Loading any link needs a small server.
