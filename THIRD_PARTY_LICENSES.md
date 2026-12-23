# 第三方组件版权与许可

AstroBox-NG 和各独立模块的作者、来源及许可说明见[项目署名](./README.md#开源许可与署名重要)。下列运行时和接口文件随[初始化脚本](./scripts/init-upstream.sh)指定的上游版本获取。文中的 `pluginsystem/` 指 `repos/AstroBox-NG/src-tauri/modules/pluginsystem/`。

## QuickJS-ng 0.18.0

[QuickJS-ng](https://github.com/quickjs-ng/quickjs/releases/tag/v0.18.0) 的 WASI 运行时采用 MIT 许可。以下全文来自 `pluginsystem/runtime-assets/quickjs-LICENSE`。

```text
The MIT License (MIT)

Copyright (c) 2017-2026 Fabrice Bellard
Copyright (c) 2017-2024 Charlie Gordon
Copyright (c) 2023-2026 Ben Noordhuis
Copyright (c) 2023-2026 Saúl Ibarra Corretgé

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## AstroBox-Plugin-WIT

[AstralSight Studios 的插件接口定义](https://github.com/AstralSightStudios/AstroBox-Plugin-WIT)采用 MIT 许可。随附的 WASI 接口另有 [WASI-LICENSE](https://github.com/AstralSightStudios/AstroBox-Plugin-WIT/blob/595bbf1eb712a48c83c41459baf18192d4f61edb/WASI-LICENSE)（Apache-2.0），见 `pluginsystem/wit/WASI-LICENSE`。以下为 `pluginsystem/wit/LICENSE` 全文。

```text
MIT License

Copyright (c) 2025 Searchstars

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
```

## Wry 0.55.1

[Wry](https://github.com/tauri-apps/wry) 提供系统 WebView 集成。仓库中的[本地版本](./docs/patches/wry-0.55.1/)保留了 [MIT](./docs/patches/wry-0.55.1/LICENSE-MIT) 和 [Apache-2.0](./docs/patches/wry-0.55.1/LICENSE-APACHE) 两份许可，可任选其一。

## CPython WASI Build 3.15.2

[CPython WASI Build](https://github.com/brettcannon/cpython-wasi-build/releases/tag/v3.15.2) 提供 Python 运行时和标准库。PSF License 及随附的第三方声明见 `pluginsystem/runtime-assets/cpython-3.15.2-wasi-sdk-33.zip` 内的 `LICENSE`。

## Noto Serif SC

客户端首页标题使用 [Noto Serif SC 的 WOFF2 字体子集](./app/ui-react/src/assets/fonts/panfang-serif.woff2)，字体内嵌版权声明为 © 2017-2023 Adobe (http://www.adobe.com/)。许可为 [SIL Open Font License 1.1](./app/ui-react/src/assets/fonts/LICENSE.txt)。该许可文件沿用网站字体的文件名，客户端实际加载的是 `panfang-serif.woff2`。
