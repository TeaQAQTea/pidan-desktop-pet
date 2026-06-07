# Pidan Desktop Pet

桌面宠物项目合集。

## Projects

- `pidan-desktop-pet/`: 普通版桌宠，内置 Pidan 动画。
- `pidan-desktop-pet-advanced/`: 高级版桌宠，支持导入、保存、切换和管理自定义宠物。

## Advanced Pet Formats

高级版支持两种宠物格式。

### Codex pet spritesheet

```text
my-pet/
  pet.json
  spritesheet.webp
```

### Split frames

```text
my-pet/
  pet.json
  frames/
    idle/
      00.png
      01.png
    waving/
      00.png
```

## Run Advanced On Mac

如果旁边的普通版目录已经安装过 Electron，可以在高级版目录运行：

```bash
cd pidan-desktop-pet-advanced
npm start
```

如需独立安装依赖：

```bash
npm install
npm start
```
