# 哪里不会点哪里 · KMP 学习

**DeepSeek Harness 中文学习插件**　·　[下载插件合集](https://github.com/Y-ian-0729/dsh-plugin-kmp/releases/latest/download/KMP-DSH-all.zip)　·　[版本与测试](https://github.com/Y-ian-0729/dsh-plugin-kmp/blob/main/VALIDATION.md)　·　[反馈问题](https://github.com/Y-ian-0729/dsh-plugin-kmp/issues)

在 DeepSeek Harness（DSH）旁边读中文过程，选一句话追问，存成能自测的知识卡片。DSH 继续管理会话、模型和工具。插件不接管任务执行。

![KMP 在 DSH 右侧栏显示中文译文和英文原文](docs/preview.png)

*截图使用本地模拟模型和示例任务。*

## 快速开始

- 在**过程**中按顺序查看已加载的英文进度和新增消息的译文。可单独授权工具输出及最终回答，随时切换中文、双语和原文。
- 选中文字点**讲一下**，也可以粘贴图片提问。独立追问不会打断主会话。
- 把有用的回答保存为**知识卡片**，按工作区搜索、自测、导出 Markdown。

当前提供 62 个 DSH 版本的安装包。其中 6 个版本完成了 Web 界面回归，0.3.0-rc.4 另做了桌面版真实模型测试。各版本功能取决于宿主提供的接口。

## 安装与升级

1. 从 [GitHub Releases](https://github.com/Y-ian-0729/dsh-plugin-kmp/releases/latest) 下载 **KMP-DSH-all.zip**，解压到长期保留的目录。GitHub 自动生成的 Source code 压缩包用于开发。DSH 需要启动过一次。安装桌面版前请从系统托盘完全退出 DSH。
2. 在解压后的文件夹打开 PowerShell，运行下面第一行预览版本和 SHA-256，第二行安装。脚本优先调用桌面版随附的 dsh.cmd。只会安装与本机完整版本号一致的一个包。
3. 重新打开 DSH，进入工作区。打开右侧边栏，在新标签页选择 **KMP 学习**。已有对话也可以点击标题旁的 **KMP 学习**。早期界面没有右侧栏时请先发起会话，再从标题按钮打开浮窗。

~~~powershell
powershell -NoProfile -File .\install.ps1 -DryRun
powershell -NoProfile -File .\install.ps1
~~~

如果系统要求签名，请先核对脚本来源，或从目录内使用桌面版随附的命令直接安装。例如本机为 0.3.0-rc.4 时运行以下命令。其他版本需替换完整文件名。桌面版安装在其他目录时可以向脚本传入 -DshPath。

~~~powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add ./kmp-dsh-0.3.0-rc.4.tgz
~~~

使用 Web 版时指定 Web 配置。请用实际提供 Web 服务的 DSH 命令，避免混用另一套桌面版。

~~~powershell
powershell -NoProfile -File .\install.ps1 -Profile web
~~~

安装成功后保留安装包原路径。DSH 可能用本地文件路径管理依赖。升级 DSH 后，从同一发行目录重新运行脚本匹配新版本。若插件管理器报告已经安装，请先在管理器移除旧版再安装，移除前建议导出重要卡片。停用可在 DSH 的「插件」页完成。离线环境仍需具备 DSH 自身的包管理运行环境。

## 版本对应

每个发布包的名称为 kmp-dsh-完整宿主版本.tgz，内部插件版本为 0.1.1-dsh.完整宿主版本。包内 engines.dsh 锁定精确版本。合集中的 README.md 与 index.json 有完整对应表，SHA256SUMS 可用于核对文件是否损坏。插件不会跨版本强行选择最近的包。

- 当前重点验证 0.3.0-rc.4 和 0.4.0-rc.1。使用独立配置的真实 DSH Web 界面，输入为本地测试模型的模拟流。桌面版与 Web 版配置分开。
- 0.1.5-alpha.1 起声明侧栏依赖，早期宿主的入口和消息能力由当时的接口决定。0.2.0-rc.2 以前不支持用此脚本管理桌面配置，可按宿主能力使用 Web 版或图形插件管理器。
- 历史兼容包按版本核对依赖，尚未在所有历史宿主逐个验证。缺少划词、存卡或翻页接口时，请使用面板里的粘贴讲解、手建卡片、主对话手动加载历史。没有流式讲解接口的旧版会等待完整答案。
- 目标清单来自 [官方发布](https://github.com/deepseek-ai/deepseek-harness/releases) 与 [npm 发布](https://www.npmjs.com/package/@deepseek-ai/dsh?activeTab=versions) 的并集。未在清单中的未来版本需要核对接口并重新构建。

## 第一次翻译

选 **过程 → 开启翻译**，选择 Bing、Google 或会话模型，确认后补译当前会话已加载的过程，并跟随新增内容。可切换中文、双语、原文，展开长段落，或只查看一条原文。打开「新会话也自动开启」会在本地记住本次选择。暂停会取消本会话中的在途翻译，已送达服务商的内容无法撤回。

翻译显示在学习面板，主聊天保留原文。范围是宿主公开给当前会话界面的思考文字、阶段回复、工具说明、子任务描述、错误与重试。工具结果中的命令输出、子任务文本、错误输出以及最终回答需要额外勾选。需要更早的消息时点「加载并补译全部历史过程」。当前会话以外的内容、未公开的推理、原始事件、读文件正文和搜索结果不在自动翻译范围内。

常用状态优先用本地词表。代码块、命令、路径和疑似凭据尽量保留原文，翻译失败时可以手动重试。隐私过滤无法保证识别所有敏感内容。外部翻译服务会接收待译文本，使用会话模型可能计费。模型回复疑似漏译或标记损坏时，插件会用同一模型对已遮罩的输入最多重新请求一次。请按项目要求选择服务。插件不会在失败时自动切换服务商。Bing 与 Google 的连通性取决于网络和服务本身。

## 学习和复习

- 选中对话文字点「讲一下」，或从过程条目进入讲解。也能输入问题、粘贴或选择小于 4 MB 的 PNG、JPEG、WebP。图片需要支持视觉的模型，并会保存到 DSH 的附件库。独立讲解使用会话模型，必要时采用 DSH 默认配置。它不会运行工具或自动向主会话发送消息。
- 讲解可停止、追问、清空。支持 Markdown 与数学公式。点击「带回对话」写入输入框草稿，旧版不支持时尝试复制。请自行核对后发送。
- 点「存为卡片」或主回答下的「存卡」，编辑问题、答案、来源后保存。支持搜索、编辑、自测、单张导出 Markdown 和删除。自测草稿不会提交给模型。
- 译文和讲解只在插件内存中暂存。偏好与文字卡片存在当前客户端的 localStorage，卡片按工作区区分，无法识别工作区时按会话区分。更换客户端、主机、浏览器端口或清理站点数据可能导致无法访问原卡片。重要卡片请及时导出。

## 开发与验证

在仓库根目录使用 Node.js 24 构建和验证。

~~~sh
npm ci
npm run release
node scripts/package.mjs --verify
~~~

完整安装包生成在 `dist/KMP-DSH-all.zip`。仅开发依赖需要 npm，发布包已包含运行所需的客户端代码，React 由 DSH 提供。主许可证见 LICENSE，打包依赖的许可文本见 lib/THIRD_PARTY.txt。

真实宿主回归脚本用法为 `node scripts/smoke.mjs <Node或Electron路径> <DSH的CLI入口js路径> [Chromium路径]`。请先构建，并安装 Playwright Chromium 或提供可执行文件。每次在 .test-profiles 下生成独立配置、使用本地测试模型、安装准确匹配的 tgz。截图在 dist/smoke 中。测试会话、日志及截图不进入发行包。

## 许可证与反馈

本社区插件公开源码，沿用 [PolyForm Noncommercial License 1.0.0](https://github.com/Y-ian-0729/dsh-plugin-kmp/blob/main/LICENSE)，保留非商业使用限制。第三方依赖适用各自的许可证。

反馈漏译时，请提供 DSH 版本、翻译服务、已脱敏的原文和预期译文。请勿上传密钥、私人代码或完整会话。
