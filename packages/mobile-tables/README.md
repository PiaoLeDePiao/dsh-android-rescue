# dsh-mobile-tables

让 DSH-Android 聊天里的 Markdown 表格不再被省略号截断。

## 为什么需要

DSH-Android 的聊天界面是原生 Compose 渲染，表格由
[mikepenz/multiplatform-markdown-renderer](https://github.com/mikepenz/multiplatform-markdown-renderer)
的 `MarkdownTable` 绘制。它的实现长这样：

```kotlin
val tableWidth = columnsCount * tableCellWidth   // 每列固定 160dp（默认）
...
MarkdownTableRow(
    maxLines = 1,                                 // 每个单元格只渲染一行
    overflow = TextOverflow.Ellipsis,             // 超出直接省略
)
```

也就是说：**单元格超过一行就被永久截断**，而且这是文本层截断，横向滚动也找不回来。
三列表格撑满手机屏幕，长文本必然变成 `…`。

改不了 app 的渲染，但可以改变喂给它的内容。

## 它做什么

1. **窄屏输出规则**：在系统提示末尾注入规则，要求长内容改用卡片列表：

   ```
   **1. 附魔"过于昂贵"**
   - 修复：铁砧花费 8→1；附魔花费 15~30→1~3（原版对比：…）
   ```

   只有"每格 ≤8 字符、≤3 列"的小表格才允许。

2. **`table_html` 工具**：确实需要宽表时，生成自包含 HTML——单元格自动换行、
   左右可滚动、表头吸顶、深色模式自适应——输出到共享存储，聊天里只给摘要和路径。

## 安装

```yaml
# <DSH_HOME>/profiles/android/cordis.patch.yml
- insert:
    - id: mobile-tables
      name: 'file:///data/user/0/io.github.jackwener.dsh/files/home/mobile-tables/index.js'
      config:
        enabled: true
        level: balanced          # balanced | strict
        htmlTool: true
        outputDir: /sdcard/Download/dsh-tables
        extraRules: ''
```

## 配置

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `level` | `balanced` | `strict` 完全禁止表格 |
| `htmlTool` | `true` | 是否注册 `table_html` |
| `outputDir` | `/sdcard/Download/dsh-tables` | HTML 输出目录 |
| `extraRules` | `''` | 追加到规则末尾的自定义文本 |

## 注意

这是一个**纯提示词驱动**的改动：它不改变 app 的渲染，只影响未来的回复。历史消息里的表格不会重排。

安装前请先跑 `check-plugin.mjs`——本插件的 `table_html` 曾经因为 `parameters` 缺少
`{type:'object', properties:{...}}` 外壳，导致所有对话返回 400。
