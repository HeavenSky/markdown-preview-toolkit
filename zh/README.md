# Markdown Preview Toolkit

[English](../README.md) · **简体中文**

> 插件市场页只显示英文版 README；插件界面会跟随 VS Code 的显示语言切换为中文。

图表、目录和 GitHub 风格的 Markdown 直接在 VS Code 内置预览里渲染，不必另装预览插件。

[![VS Marketplace](https://vsmarketplacebadges.dev/version-short/HeavenSky.markdown-preview-toolkit.svg?label=VS%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=HeavenSky.markdown-preview-toolkit)
[![Installs](https://vsmarketplacebadges.dev/installs-short/HeavenSky.markdown-preview-toolkit.svg)](https://marketplace.visualstudio.com/items?itemName=HeavenSky.markdown-preview-toolkit)
[![License](https://img.shields.io/badge/license-MIT-blue)](../LICENSE.txt)

![Markdown 文件与右侧预览：目录、任务勾选框和 GitHub 提示块](../media/screenshots/preview.png)

## 开始使用

1. 从 [VS Code 插件市场](https://marketplace.visualstudio.com/items?itemName=HeavenSky.markdown-preview-toolkit)安装。需要 VS Code 1.101 或更高版本。
2. 打开一个 Markdown 文件，执行 **Markdown: Open Preview to the Side**。
3. 预览会渲染下文介绍的各类内容，其余部分与原来完全一样。

## 在任何 VS Code 版本上显示 Mermaid 图表

`mermaid` 代码块交给 VS Code 内置的 Mermaid 渲染器（VS Code 1.121 及以上），它支持全部图类型、跟随配色主题，还能平移缩放。在更早的版本上，或内置渲染器被禁用时，插件改用 Kroki 渲染，图表照样能显示。

## 用 Kroki 渲染 PlantUML、Graphviz、D2 等图表

凡是用 [Kroki 支持的图表语言](https://kroki.io/#support)写的代码块，都会以 SVG 图片显示在白底卡片上：`plantuml`、`graphviz` 或 `dot`、`d2`、`bpmn`、`excalidraw`、`nomnoml`、`wavedrom` 等。预览时用 CSS 把文字换成预览字体、等宽文字换成编辑器字体，SVG 本身保持 Kroki 返回的原样；固定了文字宽度的图（如 PlantUML）文字可能略显拥挤。首次渲染先显示占位，图表返回后预览立即刷新；源码不变就一直使用缓存。白底卡片与深色主题不搭时，打开 `markdownToolkit.kroki.darkMode`，图表配色会反相显示以融入编辑器。

![预览中由 Kroki 渲染的 PlantUML、Graphviz 和 D2 图表](../media/screenshots/preview-scrolled.png)

**默认会把图表源码发送到公共服务器 `https://kroki.io`。** 想让图表留在本机，就在本地运行 Kroki，并在用户设置中将 `markdownToolkit.kroki.server` 指向它：

```bash
docker run -d --name kroki -p 8000:8000 yuzutech/kroki
```

```json
{ "markdownToolkit.kroki.server": "http://localhost:8000" }
```

BPMN、Excalidraw 和 diagrams.net 还需要 Kroki 的配套容器（`yuzutech/kroki-bpmn`、`yuzutech/kroki-excalidraw`、`yuzutech/kroki-diagramsnet`），见 [Kroki 安装文档](https://docs.kroki.io/kroki/setup/use-docker-or-podman/)。用 `markdownToolkit.kroki.languages` 可以映射更多语言名；Kroki 服务器的渲染结果有变化时（例如升级或更换服务器），执行 **Markdown Preview Toolkit: 清空图表缓存并刷新预览**。

## 把图表复制、另存或单独打开为 SVG

同一预览含有多张图表时，各图表使用独立的 SVG 标识。

鼠标悬停在图表上，点击右上角的源码图标，可以复制 SVG 源码、另存为 `.svg` 文件，或在 VS Code 的图片查看器中单独打开。菜单出现在 Kroki 渲染的图表上（包括改由 Kroki 渲染的 Mermaid 图），拿到的始终是 Kroki 返回的原始 SVG，而不是预览里改过样式的副本。第一次使用时，VS Code 会询问是否允许插件打开 `vscode://` 链接，勾选 **Do not ask me again for this extension** 后不再询问。

![PlantUML 图表上的源码菜单：复制、另存与单独查看 SVG](../media/screenshots/source-menu.png)

## 用目录浏览长文档

在单独一行写 `[TOC]` 或 `[[toc]]`，预览会把它换成带链接的嵌套目录。预览右上角还有一个悬浮目录栏：它高亮你正在阅读的章节，在较窄的预览里收起成一个按钮，点击条目即可跳到对应标题。

用 `markdownToolkit.toc.minLevel` 和 `markdownToolkit.toc.maxLevel` 选择收录的标题级别（默认 1 到 3），或用 `markdownToolkit.toc.sidebar` 关掉悬浮目录栏。Markdown 源文件不会被修改。

## 在预览里勾选任务

以 `[ ]` 或 `[x]` 开头的列表项会显示为勾选框。在预览里点击勾选框，Markdown 文件中对应的 `[ ]` 或 `[x]` 就会切换；改动写入文件但不自动保存，可以像普通编辑一样撤销。

第一次点击时，VS Code 会询问是否允许插件打开一个 `vscode://` 链接，因为预览正是通过这个链接通知插件的。勾选 **Do not ask me again for this extension** 后就不再询问。关闭 `markdownToolkit.taskList.clickToToggle` 后，勾选框变为只读。

![在预览里点击勾选框后，源码中的任务随之勾选](../media/screenshots/task.png)

## 写出与 GitHub 渲染一致的 Markdown

提示块、脚注和 Emoji 短码按 GitHub 的效果渲染，内置预览只会把它们显示成普通文字：

- 提示块：`> [!NOTE]`、`> [!TIP]`、`> [!IMPORTANT]`、`> [!WARNING]` 和 `> [!CAUTION]` 变成带图标的彩色提示框。Obsidian 风格的 callout 同样可用：标记后面写标题（`> [!tip] 先看这里`），加 `-`（默认收起）或 `+`（默认展开）变成可折叠的提示框，例如 `> [!faq]- 为什么？`，也可以用 `info`、`bug`、`example` 等其他类型。
- 脚注：`[^1]` 变成带链接的上标，脚注内容汇总在文末。
- Emoji 短码：`:rocket:` 变成 🚀。`:)` 这类表情符号保持原样。

每项各有一个设置（`markdownToolkit.alerts.enabled`、`markdownToolkit.footnotes.enabled`、`markdownToolkit.emoji.enabled`），修改后已打开的预览立即更新。

## 按需开启更多语法

五种不属于 GitHub 的扩展语法默认关闭，以免文件换个地方就渲染不出来。文档用到它们时再在设置中开启：

- `markdownToolkit.syntax.mark`：`==高亮文字==`
- `markdownToolkit.syntax.superscript`：`E = mc^2^`
- `markdownToolkit.syntax.subscript`：`H~2~O`
- `markdownToolkit.syntax.containers`：VitePress 风格的 `::: tip`、`::: info`、`::: warning`、`::: danger` 和 `::: details`，名字后可以跟自定义标题，例如 `::: warning 先看这里`
- `markdownToolkit.syntax.definitionLists`：定义列表，术语独占一行，下面跟一行或多行 `: 释义`

![预览中的高亮文字、上标、下标、定义列表，以及 tip、warning、details 容器](../media/screenshots/optional.png)

## 不适合的场景

本插件只扩展内置预览。需要独立的预览窗口和导出功能时，请改用 Markdown Preview Enhanced 这类专门插件。

## 了解更多

命令与设置列在插件市场页的 **Feature Contributions** 标签里。Front matter 与数学公式由 VS Code 自身处理，相关设置见 `markdown.preview.frontMatter` 和 `markdown.math.enabled`。每个版本的改动见[更新日志](./CHANGELOG.md)。

## 许可证

[MIT](../LICENSE.txt)
