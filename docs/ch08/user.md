# 我的初步想法

这一步的目标是给smcode加上日志系统，当`.smcode/config.yaml` 中的DEBUG字段为1时可以保存相关日志。

1. 请求的链接和模型名称
2. 每一次请求时发送的json完整数据
3. 模型每一次回复时接收的json完整数据，对于流式的输出，在这一次完整的回复中添加chunk计数，并体现在日志中
4. 按照下面的格式存
```

## 用户输入的消息
### send json
```
json数据
```
### receive json
#### chunk1
```
json数据
```
#### chunk2
```
json数据
```

```
5. 日志存放在 .smcode/log目录下
6. 日志名称为YYYY-MM-DD-HHMMSS.md
