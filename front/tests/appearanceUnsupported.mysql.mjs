// 同一取消旅程，使用不支持远端取消的受控图片提供方。
process.env.S05A3_KLING_ONLY = '1'
await import('./appearanceRemoteCancel.mysql.mjs')
