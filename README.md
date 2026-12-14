# 余潮 · Afterglow

**GPT-6.3 Astra** 分支收录的原生 WebGL 2 粒子爱心。两股光流沿心壁相向而行，双拍心音带动光波从心口传向边缘。

## 观看

用支持 WebGL 2 的浏览器打开仓库根目录的 [index.html](./index.html)。它包含全部着色器、样式与合成心音，可以独立下载，离线使用。移动鼠标会改变视差，轻触会拨开附近的粒子，并在自动播放受限时开启心音。

## 开发和测试

完整项目放在 [afterglow](./afterglow/)。[工程说明](./afterglow/README.md) 记录了渲染、声音和测试方式。开发需要 Node.js 和 npm，浏览器测试需要本机安装 Chrome。

```sh
cd afterglow
npm ci
npm run dev
```

运行 `npm test` 可检查语法、重新构建并执行 Chrome 测试。发布新版本时，在 `afterglow` 中运行 `npm run build`，将生成的 `dist/index.html` 复制到仓库根目录。

## 静态部署

本分支只需把根目录的 `index.html` 放到站点根目录。仓库原有的 `app.js`、`heartbeat.js` 和 `style.css` 保留供原部署脚本使用，本版页面不会加载它们。原有安装脚本默认指向 `main`，要使用本分支请注意指定 `HEART_BRANCH=GPT-6.3-Astra`。
