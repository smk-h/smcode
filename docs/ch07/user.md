# 我的初步想法

这一步的目标是让 smcode 可以通过 `/`命令切换providers和model，灵活在使用过程中选择不同的模型和供应商。

### 想要的效果

1. 当`.smcode/config.yaml`文件中有多个供应商时会在启动时让用户选择，保留这个组件，但是不在启动时渲染
2. `.smcode/config.yaml`支持同一个供应商添加多个模型：
```yaml
model:
    SMCODE_DEFAULT_HAIKU_MODEL: glm-5.2,
    SMCODE_DEFAULT_HAIKU_MODEL_NAME: glm-5.2,
    SMCODE_DEFAULT_OPUS_MODEL: glm-5.2[1M],
    SMCODE_DEFAULT_OPUS_MODEL_NAME: glm-5.2,
    SMCODE_DEFAULT_SONNET_MODEL: glm-5.2[1M],
    SMCODE_DEFAULT_SONNET_MODEL_NAME: glm-5.2,
    SMCODE_MODEL: glm-5.2
```
2. 添加命令 `/providers`，用于选择`.smcode/config.yaml`中的供应商，按下`Enter`后待选择的供应商列表显示在输入框下方，当 `/providers` 完全补全，开始输入参数时，下方出现供应商列表，可以通过上下来选择对应供应商。两列展示，第一列是名称，第二列是简介说明，选中的高亮处理，和 3 中的model效果相同。
3. 添加命令 `/models`，用于选择`.smcode/config.yaml`中已选择供应商中的模型，当 `/models` 完全补全，按下`Enter`后，下方出现模型列表，可以通过上下来选择对应模型。如下图：

![image-20260704070813396](./user/img/image-20260704070813396.png)
