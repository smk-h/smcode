# 我的初步想法

前面已经给smcode装上了mcp能力，这一章节主要是优化mcp命令。`/mcp`命令用于列出当前配置的mcp服务，分为项目和全局两种：

![image-20260708231353801](./user/img/image-20260708231353801.png)

已经自动连接成功的工具后面显示已连接并且包含一个对号，后面是一个 `·`然后是工具总数，可以上下移动选择不同的mcp server，左侧有一个`❯`指示当前选中的mcp server，当按下 Enter的时候，进入这个mcp的配置界面：

![image-20260708231723858](./user/img/image-20260708231723858.png)

显示status、Command、Args等图中信息，下面有三个选项，分别为

```text
  ❯ 1. View tools
    2. Reconnect
    3. Disable
```

（1）第一个为查看工具，点进去后是列出的工具：

![image-20260708232022133](./user/img/image-20260708232022133.png)

这一级可以继续展开，内部是逐个工具的详细信息

（2）Reconnect是重新连接工具

（3）Disable是断开逐个工具

