<script setup lang="ts">
// 路由外壳：M-02（/）、M-04（/m04）、M-09（/m09）与 M-11（/m11）共用同一项目，各页行为互不影响。
</script>

<template>
  <div class="shell">
    <nav class="topnav">
      <router-link to="/" class="nav-link">M-02 QuickAssist</router-link>
      <router-link to="/m04" class="nav-link">M-04 AskUser</router-link>
      <router-link to="/m09" class="nav-link">M-09 会话 Skill</router-link>
      <router-link to="/m11" class="nav-link">M-11 Skill</router-link>
    </nav>
    <router-view />
  </div>
</template>

<style scoped>
.shell {
  min-height: 100dvh;
  background: #f6f7f9;
}
.topnav {
  display: flex;
  gap: 8px;
  justify-content: center;
  padding: 10px 12px 0;
  background: #f6f7f9;
}
.nav-link {
  font-size: 14px;
  color: #2563eb;
  text-decoration: none;
  border: 1px solid #cbd5e1;
  background: #fff;
  border-radius: 999px;
  padding: 6px 14px;
}
.nav-link.router-link-active {
  background: #2563eb;
  border-color: #2563eb;
  color: #fff;
}
</style>
