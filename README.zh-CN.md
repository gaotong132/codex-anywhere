# Codex Anywhere

[English](README.md) · 简体中文 · [快速上手](#快速上手) · [部署指南](docs/deployment.zh-CN.md) · [全部文档](docs/README.zh-CN.md) · [v0.4.5](docs/release-0.4.5.zh-CN.md)

**用手机浏览器继续电脑或服务器上的 Codex 会话。**

Codex Anywhere 是一款供个人使用的自托管网页应用，手机无需安装 App。

## 先看这两个使用条件

1. **被连接的电脑或服务器必须开机、联网，且不能休眠。** 电脑关机后，中转服务器不会接手这台电脑上的会话。
2. **你需要一台中转服务器。** 手机和运行 Codex 的设备都要能连上它。如果你在 Linux 服务器上运行 Codex，这台服务器也可以兼做中转。

如果其中一项暂时不太方便，可以先收藏这份指南，等准备好了再来试试。

自托管的好处是**自主、安全、可控**。你决定在哪台机器上运行 Codex、存放项目文件。浏览器与连接器之间的消息和文件经过端到端加密。你可以逐台授权，也可以随时撤销访问权限。

![手机上的会话列表、实时进度和文件预览](docs/assets/readme-hero.png)

## 在手机上能做什么？

- **继续原会话**，查看执行进度、工具调用摘要和上下文用量，随时补充指令。长会话先显示最近内容，向上滚动可读更早的记录。
- **发截图和文件**，每条消息最多发 8 张截图。PDF、ZIP 等文件可单独上传，单个最大 100 MiB。
- **检查改动**，点开文件变更统计查看本轮代码差异，直接预览源码、Markdown、Mermaid 图表、HTML 和图片。
- **取回结果**，点击回复中文件卡片的「下载」，确认后即可保存原文件。网络中断后可在原浏览器续传。
- **切换设备**，在侧栏查看在线状态。两台设备在线时，点设备名就能切换。

## 在哪台设备上运行 Codex？

每台运行 Codex 的设备各装一个连接器。切换设备时，会话、文件和正在运行的任务都留在原设备上。

| 使用场景 | 运行方式 |
| --- | --- |
| 继续已有的桌面会话 | 在 **Windows 电脑**上登录并运行 Codex Desktop，保持联网，避免休眠。 |
| 笔记本关机后继续运行任务 | 在 **Linux 服务器**上登录 Codex CLI 并启动任务。不同会话可以并行运行。 |

如果 Desktop 提供相应接口，可以在网页选择下一条消息使用的**模型和思考强度**。部分版本仍需在电脑上审批、停止任务或修改权限。由连接器运行的任务可在网页处理审批或停止当前轮次。详见[桌面端支持情况](docs/deployment.zh-CN.md#桌面端支持情况)。

## 快速上手

中转服务器上的[转发服务](docs/assets/how-it-works.svg)提供网页，连接手机与运行 Codex 的设备。个人电脑主动发起连接，无需公网 IP，也无需开放入站端口。

想让 Codex 帮你安装，可以直接复制[部署提示词](docs/deployment.zh-CN.md#最省事的方式把部署交给-codex)。也可以按以下步骤手动部署。

1. 在 Linux 服务器上安装 Git、Docker Engine 和 Docker Compose v2，然后**启动转发服务**。

   ```bash
   git clone https://github.com/gaotong132/codex-anywhere.git
   cd codex-anywhere
   ./scripts/relay.sh setup
   ```

   保留默认监听地址 `127.0.0.1:3300`，避免将端口直接暴露到公网。通过 HTTPS/WSS 反向代理、私有 VPN 或安全隧道[配置访问入口](docs/deployment.zh-CN.md#1-启动转发服务)。

2. 在运行 Codex 的设备上安装 Node.js 22.12+，按 [Windows](docs/deployment.zh-CN.md#2a-安装-windowsdesktop-连接器) 或 [Linux](docs/deployment.zh-CN.md#2b-安装-724-linuxecs-连接器) 指南**安装连接器**。连接器和转发服务应使用同一 Git 提交。

3. 回到转发服务器，为每个新连接器运行一次 `approve`，再用 `pair` **生成配对链接**。将示例网址换成手机实际访问的地址。

   ```bash
   ./scripts/relay.sh approve
   ./scripts/relay.sh pair https://codex.example.com
   ```

   链接 **10 分钟内有效，仅可使用一次**。用手机打开链接或扫描二维码，点击「配对」，然后选择设备，打开已有会话或新建任务。

## 安全与支持

转发服务提供网页、管理设备信任，也能看到连接元数据。

配对后的浏览器可以查看会话，也能预览项目目录外的部分文件。只配对你信任的浏览器，发现安全问题请按[安全策略](docs/SECURITY.zh-CN.md)私下报告。

[常见问题](docs/deployment.zh-CN.md#排查问题) · [浏览器扩展（实验性）](extension/README.zh-CN.md) · [更新日志](CHANGELOG.zh-CN.md) · [参与贡献](docs/CONTRIBUTING.zh-CN.md) · [社区讨论](https://github.com/gaotong132/codex-anywhere/discussions) · [提交问题](https://github.com/gaotong132/codex-anywhere/issues)

本项目由社区独立维护，与 OpenAI 无隶属关系。采用 [MIT 许可证](LICENSE)。
