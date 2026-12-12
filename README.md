# 照片投票站

上传一张照片报名，别人能看见并投票。

## 本地跑
```bash
npm install
npm start
# 打开 http://localhost:3000
```

## 部署到 Render
1. 这个仓库推到 GitHub
2. Render → New → Web Service → 选这个仓库
3. Build Command `npm install`，Start Command `npm start`
4. 环境变量：DAILY_QUOTA（每人每日票数）、ADMIN_TOKEN（管理接口口令）

## 注意
Render 免费版的磁盘是临时的，**重新部署会清空 data/ 和 public/uploads/**。
想长期保留照片，挂一个 Persistent Disk 到 `/opt/render/project/src/data` 和 `/opt/render/project/src/public/uploads`，或者把照片转存到 S3/图床。

## 接口
- GET  /api/state —— 全部选手 + 当前 IP 的剩余票数
- POST /api/players —— 报名（multipart：name, motto, photo）
- POST /api/vote/:id —— 投一票
- POST /api/admin/reset?token=xxx —— 清空所有选手和票数
- DELETE /api/admin/players/:id?token=xxx —— 删一个选手
