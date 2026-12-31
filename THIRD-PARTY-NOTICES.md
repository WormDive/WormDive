# Third-party notices

WormDive includes or downloads these parts. Each keeps its own license, which the WormDive license does not change.

| Part | Used for | License | Text |
| --- | --- | --- | --- |
| [Electron](https://github.com/electron/electron), with Chromium, Node.js, and FFmpeg | The app itself | MIT and others | `LICENSE.electron.txt` and `LICENSES.chromium.html` next to `WormDive.exe` |
| [Parakeet TDT 0.6b Ultra](https://huggingface.co/moondream/parakeet-ultra) by Moondream, trained further from [Parakeet TDT 0.6b v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) by NVIDIA, converted to 8-bit ONNX by [k2-fsa](https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-ultra-int8). WormDive uses it unchanged | Speech to text | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | `resources/voice-model/PARAKEET-LICENSE.txt` |
| [Qwen3-ASR 0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B) by the Qwen team, [converted to 8-bit ONNX](https://github.com/Wasser1462/Qwen3-ASR-onnx) by Wasser1462 and published by [k2-fsa](https://huggingface.co/csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25). Not included, downloaded only when you ask for it | Speech to text in more languages | Apache 2.0 | The same text as Kokoro |
| [DINOv2 small](https://huggingface.co/facebook/dinov2-small) by Meta, [converted to ONNX](https://huggingface.co/onnx-community/dinov2-small) by the ONNX community. Not included, downloaded only when you ask for it | Recognizing objects in games | Apache 2.0 | The same text as Kokoro |
| [Silero VAD](https://github.com/snakers4/silero-vad) | Noticing speech | MIT | `resources/voice-model/SILERO-LICENSE.txt` |
| [3D-Speaker CAM++](https://modelscope.cn/models/iic/speech_campplus_sv_zh_en_16k-common_advanced), converted by [k2-fsa](https://github.com/k2-fsa/sherpa-onnx) | Telling the voices in a meeting apart | Apache 2.0 | The same text as Kokoro |
| [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), converted by [k2-fsa](https://github.com/k2-fsa/sherpa-onnx) | The reply voice | Apache 2.0 | `resources/reply-voice/KOKORO-LICENSE.txt` |
| [Pronunciation list](https://huggingface.co/csukuangfj/kokoro-multi-lang-v1_0), made from [Misaki](https://github.com/hexgrad/misaki) | The reply voice | Apache 2.0 | The same text as Kokoro |
| [potion-base-8M](https://huggingface.co/minishlab/potion-base-8M) by Minish Lab, stored in fewer bits | Understanding requests by their meaning | MIT | Below |
| The icon recognizer in `src/icon-model`, trained for WormDive on [Material Icons](https://github.com/google/material-design-icons), [Material Design Icons](https://github.com/Templarian/MaterialDesign), and [Carbon](https://github.com/carbon-design-system/carbon) (Apache 2.0), [Fluent](https://github.com/microsoft/fluentui-system-icons), [Tabler](https://github.com/tabler/tabler-icons), [Phosphor](https://github.com/phosphor-icons/core), [Bootstrap](https://github.com/twbs/icons), [Heroicons](https://github.com/tailwindlabs/heroicons), and [Ant Design](https://github.com/ant-design/ant-design-icons) icons (MIT), and [Lucide](https://github.com/lucide-icons/lucide) (ISC). None of their pictures are included | Recognizing icons | As WormDive | The licenses are at the links |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | Running the speech models | Apache 2.0 | The same text as Kokoro |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime), and its web version | Running the speech models and recognizing objects | MIT | Below, with [the parts it contains](https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt) |
| [OpenFst](https://www.openfst.org/) | Inside sherpa-onnx | Apache 2.0 | The same text as Kokoro |
| [kaldifst](https://github.com/k2-fsa/kaldifst), [kaldi-decoder](https://github.com/k2-fsa/kaldi-decoder), [kaldi-hmm-gmm](https://github.com/csukuangfj/kaldi-hmm-gmm), [kaldi-native-fbank](https://github.com/csukuangfj/kaldi-native-fbank), [kaldi-native-io](https://github.com/csukuangfj/kaldi-native-io), [simple-sentencepiece](https://github.com/pkufool/simple-sentencepiece) | Inside sherpa-onnx | Apache 2.0 | The same text as Kokoro |
| [Eigen](https://gitlab.com/libeigen/eigen) | Inside sherpa-onnx | MPL 2.0 | [Mozilla](https://www.mozilla.org/MPL/2.0/). The source code is at the first link |
| [KISS FFT](https://github.com/mborgerding/kissfft) | Inside sherpa-onnx | BSD 3-Clause | Below |
| Direct3D shader compiler (`d3dcompiler_47.dll`) | Drawing the windows, part of Electron | Microsoft Windows SDK terms | [Microsoft](https://learn.microsoft.com/legal/windows-sdk/redist) |
| [Koffi](https://github.com/Koromix/koffi) | Calling Windows | MIT | `node_modules/koffi/LICENSE.txt` |
| [ssh2](https://github.com/mscdex/ssh2), [basic-ftp](https://github.com/patrickjuchli/basic-ftp), [Nodemailer](https://github.com/nodemailer/nodemailer), [ImapFlow](https://github.com/postalsys/imapflow), [MailParser](https://github.com/nodemailer/mailparser), and the packages they need | File servers and email under Connections | MIT, MIT-0, ISC, BSD 3-Clause, Unlicense | The license file in each folder of `node_modules` |
| [franc](https://github.com/wooorm/franc) and the packages it needs | Noticing which language a text is in | MIT | [franc](https://github.com/wooorm/franc/blob/main/license), and the license file in the folders of the others |
| [Chart.js](https://github.com/chartjs/Chart.js) | Charts under AI, Compare models | MIT | `node_modules/chart.js/LICENSE.md` |
| [Font Awesome Free](https://fontawesome.com/license/free) icons | Icons | CC BY 4.0 | [Creative Commons](https://creativecommons.org/licenses/by/4.0/) |
| [Model Context Protocol SDK](https://github.com/modelcontextprotocol/typescript-sdk), [Zod](https://github.com/colinhacks/zod), and the packages they need | Tools and checking input | MIT, ISC, BSD | The license file in each folder of `node_modules` |

In the installed app, `node_modules` is in `resources/app`.

## potion-base-8M

~~~text
MIT License

Copyright (c) 2024 Thomas van Dongen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~

## ONNX Runtime

~~~text
MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~

## KISS FFT

~~~text
Copyright (c) 2003-2010 Mark Borgerding. All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
this list of conditions and the following disclaimer in the documentation
and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors
may be used to endorse or promote products derived from this software without
specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE
USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
~~~
