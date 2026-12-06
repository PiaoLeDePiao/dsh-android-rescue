# dsh-android-rescue — DSH-Android 插件事故救援方案

一套针对 DeepSeek Harness Android 端（DSH-Android）**插件故障的预防与救援**方案。目标场景：装了一个坏插件后，模型全对话报错、无法自愈——本仓库提供出事前的预防、出事时的救援工具、出事后的复盘方法。

## 事故背景（2026-12-06）

一个本地表格插件把工具 `parameters` 写成了字段映射（缺少 `{type:'object', properties:{...}}` 外壳）。工具定义随每个请求发送，于是 API 对所有对话返回 400：

```
Invalid schema for function 'table_html': at '/title': {"type":"string",...}
```

表现为"一发送就报错、任何对话任何模型都不可用"，且**加载日志干净**（插件语法正确、引擎正常启动），只能通过删 patch + 安全模式恢复。完整复盘见 [docs/INCIDENT-2026-12-06.md](docs/INCIDENT-2026-12-06.md)。

## 组件

### 1. dsh-rescue-sentinel — 救援哨兵插件

引擎内的自救插件（`packages/rescue-sentinel/`）：

- **工具 schema 自检**：每次组装提示词时检查所有工具，发现同款非法 schema 立即记录告警
- **救援指令执行**：扫描 `/sdcard/Download/dsh-rescue-*.json`，支持禁/启用本地插件、暂停插件包、开关安全模式、快照日志
- **错误记录与提醒**：监听 `agent/error` / `agent/request-error`，事后把故障注入上下文提醒模型收尾
- **看门狗**：探测 PWA supervisor 存活，掉线自动拉起（需要 Shizuku）
- **自愈**：配置写歪只告警不空转；所有加载期操作 try/catch，绝不牵连引擎

安装：在 profile 的 `cordis.patch.yml` 加：

```yaml
- insert:
    - id: rescue-sentinel
      name: 'file://<本机路径>/packages/rescue-sentinel/index.js'
      config:
        enabled: true
        watchDirectory: /sdcard/Download
        rescueDirectory: /sdcard/Download/工作台/dsh救援
        autoDisableUnsafeTools: false
        remindOnErrors: true
```

### 2. dsh-plugin-safety — 安装安全技能

给 agent 用的强制流程（`skills/dsh-plugin-safety/`）：区分加载期故障与请求期故障、安装前三道硬闸、灰度与回滚纪律、外部救援通道。配套 `scripts/check-plugin.mjs`：真实执行插件 `apply` 并递归校验每个工具的 schema，能精确拦截本次事故的写法。

```sh
node skills/dsh-plugin-safety/scripts/check-plugin.mjs <插件目录或 index.js>
```

## 救援通道（无 root 的 Android）

外部工具（文件管理器、Shizuku、run-as）都进不了 `/data/data`，能改私有目录的只有：

1. **app 自带安全模式**：连续两次启动失败自动触发，或手动开启（跳过全部第三方插件）
2. **救援哨兵指令文件**：把 `dsh-rescue-*.json` 放进 `/sdcard/Download/`，重启 DSH 后执行

## 许可证

MIT
