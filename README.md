# DSH-Android 救援套件

给 **DeepSeek Harness（DSH）Android 版**用的一套插件故障**预防 / 诊断 / 救援**方案。

DSH-Android 把插件跑在 app 私有目录（`/data/data/io.github.jackwener.dsh/...`）里。这里没有 root、app 不是 debuggable、Shizuku 身份也只是 `uid=2000(shell)`——**一旦装错插件，外面任何工具都进不去那个目录去修**。更麻烦的是，有些故障不是"装不上"，而是插件挂载成功、引擎正常启动，却让**每一次对话都返回 400**，模型自己也瘫了，只能靠 app 的安全模式逐个排查。

这套东西就是为了把这件事变得可控。

## 主要内容

| 组件 | 作用 |
|---|---|
| `packages/rescue-sentinel` | **救援哨兵**（DSH 插件）：启动时执行 `/sdcard` 上的救援指令，逐轮自检工具 schema，记录请求错误，并在下次对话提醒模型做复盘 |
| `rescue-console/index.html` | **救援台**（离线单文件网页）：选插件 → 一键禁用/启用、开安全模式、快照日志，生成指令文件丢进 `/sdcard/Download/`，重启后由哨兵执行 |
| `skills/dsh-plugin-safety` | **安全技能**：区分加载期/请求期故障、安装前三道硬闸、回滚纪律 |
| `skills/dsh-plugin-safety/scripts/check-plugin.mjs` | **安装前校验器**：真正执行 `apply`、收集注册的工具、按 OpenAI function 格式校验 schema |
| `packages/mobile-tables` | **窄屏表格**（附带插件）：让 Markdown 表格在手机窄屏上不被省略号截断 |

## 这次事故是什么

2026-12-06 凌晨，为了修 "手机上的 Markdown 表格显示不全"，写了一个很简单的插件 `dsh-mobile-tables`：注入一段系统提示规则，再注册一个把宽表写成 HTML 文件的工具。

装进 profile 重启之后，**一发送消息就报错，所有对话、所有模型全部不可用**，最后靠删掉 patch、打开 app 安全模式才抢救回来。

根因只有一行：

```
Invalid schema for function 'table_html': at '/title':
  {"type":"string","description":"表格标题，写入页面标题与文件名。"}
```

出问题的工具 `parameters` 少了一层外壳——把字段直接摊在了顶层，而 API 要求顶层必须是 `{"type":"object","properties":{...}}`。

这件事的可怕之处不在写法，而在**为什么没被拦住**：

- 工具定义会随**每一个请求**发送，所以一个插件的 schema 非法 = 全部对话 400，跟用哪个模型、开哪个会话无关；
- `node --check` 语法全对；
- 离线单测全过（只测了 JS 逻辑，没测 schema 结构）；
- `--dump-config` 也通过（只合成 YAML，不校验工具定义）；
- 引擎日志里没有崩溃记录——**这属于请求期故障，加载期一点事都没有**。

事故复盘与改进措施见 [`docs/INCIDENT-2026-12-06.md`](docs/INCIDENT-2026-12-06.md)。

## 三层防护怎么配合

1. **装之前**：`check-plugin.mjs` 真正执行 `apply` 并按 API 规则校验工具 schema。本次事故的写法它会直接点名：

   ```
   ❌ tool "table_html".parameters: 缺少 {type:'object', properties:{...}} 外壳，
      直接把字段摊在了这一层（键: title）—— 这是会 400 的写法
   ```

2. **装了之后**：救援哨兵每轮对话自检所有工具定义，发现同款问题就记录并在下次对话提醒模型收尾；异常也会写进救援目录。

3. **彻底坏了之后**：救援台生成指令文件 → 重启 → 哨兵执行禁用/恢复。

## 快速开始

### 救援台（不需要安装东西）

用手机浏览器打开 `rescue-console/index.html`，可以"添加到主屏幕"。它完全离线，不依赖 DSH 运行，也不访问任何网络。

### 救援哨兵

```yaml
# 加进 <DSH_HOME>/profiles/android/cordis.patch.yml
- insert:
    - id: rescue-sentinel
      name: 'file:///data/user/0/io.github.jackwener.dsh/files/home/dsh-rescue/index.js'
      config:
        enabled: true
        watchDirectory: /sdcard/Download
        rescueDirectory: /sdcard/Download/工作台/dsh救援
        autoDisableUnsafeTools: false
        remindOnErrors: true
```

重启 DSH 后它会自动：拉取插件清单到救援台目录、扫描并执行救援指令、逐轮自检工具 schema。

### 安装前校验（强烈建议）

```bash
node skills/dsh-plugin-safety/scripts/check-plugin.mjs <插件目录>
```

退出码 0 = 通过，1 = 有会 400 的问题。

## 能做什么，不能做什么（说明清楚）

- ✅ 能：禁用/启用本地 `file://` 插件、暂停/恢复 npm 插件包、开关安全模式、回滚 patch 备份、快照日志、事后提醒
- ❌ 不能：直接读写 `/data/data`。**任何外部工具都做不到**（无 root / 非 debuggable / Shizuku 是 uid 2000），所以救援台生成的是"指令文件"，由引擎内的哨兵执行
- ❌ 不能：救"引擎根本起不来"的情况——那要靠 app 自带的连续 2 次失败自动进安全模式
- ⚠️ 注意：指令会在引擎启动约 2.5 秒后真实执行，测试完记得清掉 `/sdcard/Download/dsh-rescue-*.json`

## 环境

- DSH-Android 引擎 `0.2.1-rc.5`
- 插件为纯 ESM 单文件，无第三方依赖，不需要构建
- 写文件全部走 Node 内置 `node:fs`

## 许可

MIT
