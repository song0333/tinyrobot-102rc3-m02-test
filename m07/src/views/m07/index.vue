<script lang="ts" setup>
import { onMounted, onUnmounted } from 'vue'
import GeneralLayout from '@/layout/general-layout.vue'

// M-07 测试页：页面工具 get-current-region 读取本页 #m07-region 的实时内容。
// 工具随本页挂载注册、随本页卸载注销（AbortController），离开本页后工具即不可用。
const toolAbortController = new AbortController()

onMounted(() => {
  document.modelContext.registerTool(
    {
      name: 'get-current-region',
      title: '读取当前区域',
      description:
        '读取当前页面的内容。返回当前页面主要内容区域（M-07 测试区域）的文字，包括标题、段落和清单，以及当前页面地址。只能读取当前所在页面的内容，不能读取其他页面。',
      execute: async () => {
        const el = document.querySelector('#m07-region')
        const path = window.location.pathname
        const text = el ? (el as HTMLElement).innerText.trim() : '（未找到内容区域 #m07-region）'
        return {
          content: [{ type: 'text', text: `当前页面地址：${path}\n当前页面内容：\n${text}` }],
        }
      },
    },
    { signal: toolAbortController.signal },
  )
})

onUnmounted(() => {
  toolAbortController.abort()
})
</script>

<template>
  <GeneralLayout :breadcrumb="['menu.systemManager', 'menu.m07test']">
    <div class="m07-page">
      <h1>M-07 测试页：WebMCP 页面工具 + 远程 MCP</h1>
      <p class="m07-hint">
        本页用于 M-07 验收：页面工具 get-current-region 读取下方内容区域；
        远程工具 get-test-record（M-07 测试 MCP）查询测试记录 M07-TEST-001。
        请按检查清单操作：先在 MCP 面板启用两个服务，再分别提问。
      </p>

      <section id="m07-region" class="m07-region">
        <h2>M-07 测试区域：当前页面内容</h2>
        <p>
          这里是 M-07 测试页的当前区域。页面工具 get-current-region 会读取这段文字并返回给模型，
          模型应当在回答中复述这里的内容，以此证明它确实读到了当前页面。
        </p>
        <p>
          第二段：本次测试的区域标识是 M07-REGION-01，区域名称为“演示内容区”。
          这段文字是写死在页面里的固定内容，不是模型编出来的；核对时请逐字比对。
        </p>
        <ul>
          <li>清单一：红色苹果</li>
          <li>清单二：蓝色雨伞</li>
          <li>清单三：绿色笔记本</li>
        </ul>
        <p>区域标识：M07-REGION-01</p>
      </section>
    </div>
  </GeneralLayout>
</template>

<style lang="less" scoped>
.m07-page {
  padding: 16px 24px;
  max-width: 860px;

  h1 {
    font-size: 20px;
    margin-bottom: 12px;
  }

  .m07-hint {
    color: #666;
    margin-bottom: 20px;
  }

  .m07-region {
    border: 1px solid #d9d9d9;
    border-radius: 8px;
    padding: 16px 20px;
    background: #fff;

    h2 {
      font-size: 16px;
      margin-bottom: 10px;
    }

    p {
      margin-bottom: 10px;
      line-height: 1.6;
    }

    ul {
      margin: 0 0 10px 20px;
      line-height: 1.8;
    }
  }
}
</style>
