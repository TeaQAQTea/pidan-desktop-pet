# Pidan Desktop Pet Advanced

高级版桌宠，支持右键切换内置宠物和导入自定义宠物文件夹。

## 功能

- 透明无边框窗口
- 可拖拽移动
- 鼠标悬停显示小透明缩放按钮
- 右键菜单切换动作、大小、宠物
- 支持导入自定义宠物文件夹
- 导入后会复制到应用宠物库并保存
- 支持记住上次选择的宠物
- 右键菜单支持管理并删除已导入宠物
- 自定义宠物显示名优先使用文件夹名
- Codex pet spritesheet 会自动跳过透明空白帧
- Windows 可打包为便携版 `.exe`

## 自定义宠物格式

支持两种格式。

### 1. Codex pet spritesheet 格式

可以直接导入类似这样的文件夹：

```text
rara/
  pet.json
  spritesheet.webp
```

`pet.json` 示例：

```json
{
  "id": "rara",
  "displayName": "Rara",
  "description": "A custom Codex pet.",
  "spritesheetPath": "spritesheet.webp"
}
```

要求 spritesheet 是 8 列 x 9 行，每格 192x208，也就是常见 Codex pet atlas：`1536x1872`。

### 2. 拆帧目录格式

选择一个文件夹，里面放 `pet.json` 和 `frames` 目录：

```text
my-pet/
  pet.json
  frames/
    idle/
      00.png
      01.png
      02.png
    waving/
      00.png
      01.png
    running/
      00.png
      01.png
```

最少必须有：

```text
frames/idle/00.png
```

`pet.json` 示例：

```json
{
  "id": "my-pet",
  "name": "我的宠物",
  "framesDir": "frames",
  "actions": {
    "idle": { "frames": 3, "fps": 6, "label": "我在呢" },
    "waving": { "frames": 2, "fps": 6, "label": "嗨" },
    "running": { "frames": 2, "fps": 8, "label": "开工" }
  }
}
```

支持的常用动作名：

```text
idle, waving, running, jumping, waiting, review, failed
```

没有写在 `pet.json` 里的动作，会根据 `frames/<动作名>/` 里的图片数量自动推断。

## 本机运行

```bash
npm install
npm start
```

## 打包 Windows exe

```bash
npm install
npm run dist
```

生成的便携版 exe 会在：

```text
release/Pidan-Desktop-Pet-Advanced-1.0.0-x64.exe
```
