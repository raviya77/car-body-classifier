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

## Run it

Opening `index.html` by double-click doesn't work, because browsers block JavaScript modules there. Use a small local server (needs Node 22 or newer):

    npm start        # prints a local address, and one to open on your phone
    npm test

The first `npm start` downloads the `serve` tool. Any other static server works too, such as `python -m http.server` or the VS Code Live Server extension. To publish the app, upload this folder to any static web host.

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
- One car per photo. The corner frame on photos is a fixed aiming guide, not a detection.
- There is no "no car" check. The model will name a body type for any picture.
- Below 60% shows the low-confidence screen, and 80% or more counts as "High Match". Both are in `js/scans.js`.
- "Typical for this type" and the comparison table are general facts from `js/data.js`, not read from the photo.
- Scans, photos and corrections stay in the visitor's browser. Corrections are not sent anywhere yet.
- Image links only work for sites that let other pages read their images. Loading any link needs a small server.
