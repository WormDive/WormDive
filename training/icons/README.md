# Training the icon recognizer

WormDive recognizes icons with a small model in `src/icon-model`. It was trained here, from free icon sets, and is part of the app, so nothing has to be downloaded. You only need this folder to train it again, for example after you add a kind of icon to `concepts.cjs` or change `src/icon-look.js`.

It takes about an hour on a PC with a graphics card. Copy this folder to an empty folder outside of the project, and run these in it, with `WORMDIVE` set to the folder of the project:

1. `npm install --ignore-scripts @material-design-icons/svg @fluentui/svg-icons @tabler/icons lucide-static @phosphor-icons/core bootstrap-icons ionicons @mdi/svg heroicons @primer/octicons @carbon/icons eva-icons @ant-design/icons-svg @vscode/codicons @tensorflow/tfjs@4.22.0 @tensorflow/tfjs-backend-webgpu@4.22.0`
2. `node list.cjs` sorts the icons into kinds by their names.
3. `electron main.cjs masks.html` draws each of them once.
4. `python words.py` draws words and letters, which are no icons.
5. `node gen.cjs 0 1 train 1` and `node gen.cjs 0 1 held 9` draw them the way apps show them: in many sizes, colors, and buttons, with noise, and crossed out.
6. `electron main.cjs train.html` trains. After each round it shows how well icons from the four sets that were kept out are recognized.
7. `node pack.cjs` writes the model into `src/icon-model`.

The icon sets are under the MIT, ISC, and Apache 2.0 licenses. The codicons (CC BY 4.0) are used only to test, not to train. None of the pictures are in the app.

The small gray pictures in `test/fixtures/icons.json` come from [Ionicons](https://github.com/ionic-team/ionicons), [Octicons](https://github.com/primer/octicons), and [Eva Icons](https://github.com/akveo/eva-icons), all under the MIT license.
