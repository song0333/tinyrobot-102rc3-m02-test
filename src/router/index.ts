import { createRouter, createWebHistory } from 'vue-router'
import M02View from '../views/M02View.vue'
import M04View from '../views/M04View.vue'
import M11View from '../views/M11View.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'm02', component: M02View },
    { path: '/m04', name: 'm04', component: M04View },
    { path: '/m11', name: 'm11', component: M11View },
  ],
})

export default router
