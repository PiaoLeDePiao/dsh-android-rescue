# pwa-supervisor — 独立于 DSH 引擎的 PWA 托管系统

单文件 Node 服务（零依赖），由 Shizuku 以 `nohup` 启动后被 init 领养，**DSH 引擎死活不影响它**。
管理台 `http://127.0.0.1:8686/`，注册的应用从 8800 起自动分配端口。

## 为什么存在

DSH-Android 引擎随 app 休眠/被杀，任何挂在引擎里的 HTTP 服务都会一起消失（浏览器显示"无法连接"）。
Shizuku 启动的进程不随 app 死，所以 PWA 由它托管才能做到"不开 DSH 也能打开"。

## 启动（Shizuku / adb shell）

```sh
NODE=/data/app/~~<hash>/io.github.jackwener.dsh-<hash>/lib/arm64/libdshnode.so
nohup "$NODE" /sdcard/Download/工作台/pwa-apps/supervisor.mjs >>/sdcard/Download/工作台/pwa-apps/logs/supervisor.log 2>&1 &
```

首次运行生成 `apps.json`（含管理 token）。token 在管理台 URL 后加 `?token=` 使用。

## API（管理端口 8686，需 token）

- `GET /api/apps` 列表（含运行状态）
- `POST /api/apps/register` `{id,name,type:"static"|"script",dir|script,port?}` 自动分配端口并启动
- `POST /api/apps/{id}/{start|stop|restart|enable|disable|delete|update}`
- `POST /api/apps/{id}/port` `{port}` 挪端口

静态应用由 supervisor 进程内直接 serve；脚本型应用 fork 独立 node 子进程，异常退出按 `autoRestart` 自动拉起。
supervisor 自身重启时会自动启动所有 `enabled` 应用。

## 手机重启后

supervisor 不随开机自启；打开一次 DSH 后，救援哨兵（`dsh-rescue-sentinel`）的看门狗会探测 8686 并自动拉起。
