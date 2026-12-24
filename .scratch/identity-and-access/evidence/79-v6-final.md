# V6 最终复验通过

执行前后为 6c0bac9db8c84a08d513ebe947dba54df0ecc4f4，backend 无工作树改动。沿第 75 票原步骤运行未修改的 75-dual.py，覆盖建章权限调整。专用 MySQL 8.0.39 两空库分别正式迁移至 69ad3f92bc11，READ COMMITTED，独立连接池，共用临时 MinIO 桶的两个受限范围，默认应用数据库为内存 SQLite。

两侧同号建项目、建章、保存及重放、演员图片关联、Worker 中断接管均通过，受控提供方各实收一次。互查文件、任务状态、结果与事件均返回 404。甲侧回执写入故障回滚和限定清理后重建两侧连接池，历史、正文、依据、文件和任务保持不变。临时容器已自动清理。范围仅限同主机、同进程两组 Worker，不涵盖生产分库、跨库事务、真实账号或 S06d。

原始结果如下。

```
127.0.0.1 - - [24/Dec/2026 06:33:19] "POST /v1/chat/completions HTTP/1.1" 200 -
127.0.0.1 - - [24/Dec/2026 06:33:19] "POST /v1/chat/completions HTTP/1.1" 200 -
bc741792293a4f298e564a7e5f95ee73 ('甲bc7417', '乙bc7417') ['75d020f27077401f9379d66175118bc6', '3b7b1043cc764dd4a564b2a0778a6eda'] ['2c2d81e12c4aa08dbd9938e3b7ccbce6e44186063d4ddd78eb0b965adf0beb64', 'cc9575b2e2a7ce6d9efb679a8e6407214a983a1307c3179964eccecb5ed41cd0']
['film/tasks/c444b4b8f74a42f7924fe0374e9b20cd', 'film/tasks/3322cff1fbc042a2a93729515bab0790']
V6 passed
```
