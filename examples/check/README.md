# Browser check

One page that shows whether the SDK works in a browser. It runs 50 checks in about half a minute and gives a table you can paste into an issue. Nothing is uploaded, and it needs no camera, microphone or model.

## Run it

From the repository root, with Python 3 installed:

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Open **http://127.0.0.1:8080/examples/check/**, press **Run the checks** and keep the tab in front: recording is in real time, and browsers slow hidden tabs. Then press **Copy as Markdown**. Add `?auto` to the address to start at once, but the recorded sound check may then fail, because browsers keep sound off until you click.

**To check frame-by-frame encoding**, the page needs a local copy of the optional `mediabunny` peer (MPL-2.0). Without it, those five checks say *Not run*.

```sh
npm pack mediabunny@1.62.1
mkdir -p examples/check/vendor
tar -xzf mediabunny-1.62.1.tgz -C examples/check/vendor --strip-components=3 package/dist/bundles/mediabunny.mjs
```

Git ignores the `vendor` folder.

## On a phone

WebGPU and WebCodecs work only on `https` or `localhost`.

- **Android:** connect by USB with debugging on, run `adb reverse tcp:8080 tcp:8080`, and open the same `127.0.0.1` address on the phone.
- **iPhone and iPad:** serve the folder from an `https` address you control.
- **Over plain Wi-Fi:** start the server with `--bind 0.0.0.0` and open `http://<your computer's address>:8080/examples/check/`. This shares the folder with everyone on that network, so stop the server afterwards. The looks and the real-time recordings run; WebGPU and encoding say *Not run*.

## What it checks

| Group | What runs | What is right |
| --- | --- | --- |
| Looks | Every grade, film look, print, glitch, transition and camera look on the CPU | The stored picture, byte for byte or within a small color difference |
| Canvas | One picture written and read back | The same bytes |
| Graphics card | Grades, LUTs, prints and one camera frame on WebGPU | The CPU's picture, within 1 of 255. Riso may differ in up to 0.5% of values |
| Video export | MP4 and WebM, encoded and recorded, with sound and with a finish | The file opens with the right size, length, colors and sound |

*Not run* means the browser lacks something, and the detail says what. *Fail* means the result is wrong: please [open an issue](https://github.com/OptimaiNetwork/optimai-creative-agents/issues) with the table.

Some privacy settings add noise to what a page reads from a canvas. The **Canvas** check fails then, and that is the browser's choice, not a fault in the SDK.

## Change it

The list is in `cases.mjs`. Looks join it by themselves from the SDK's tables. After you change a look on purpose, or add one, run `node scripts/check-expected.mjs` to store the new expected values, and review the difference in `expected.mjs`.
