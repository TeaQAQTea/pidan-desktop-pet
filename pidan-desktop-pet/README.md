# Pidan Desktop Pet

一个用 Electron 制作的 Windows 桌面小挂件/桌宠，使用当前项目里的 pidan 动画帧。

## 功能

- 透明无边框窗口
- 可拖拽移动
- 始终置顶
- 右键菜单切换动作、大小、退出
- 双击在待机和挥手之间切换
- Windows 可打包为 `.exe`

## 本机运行

```bash
npm install
npm start
```

## 打包 Windows exe

在 Windows 电脑上进入本目录后运行：

```bash
npm install
npm run dist
```

生成的便携版 exe 会在：

```text
release/
```

如果想生成安装包：

```bash
npm run dist:installer
```

## GitHub Actions 自动打包

如果没有 Windows 电脑，可以把这个目录提交到 GitHub，然后启用 `.github/workflows/build-windows.yml`，它会在 Windows runner 上生成 exe。
