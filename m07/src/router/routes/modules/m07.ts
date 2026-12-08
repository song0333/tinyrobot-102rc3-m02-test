import { RoleType } from '@/types/roleType'

export default {
  path: 'm07-test',
  name: 'M07Test',
  id: 'M07Test',
  label: 'M07Test',
  component: () => import('@/views/m07/index.vue'),
  meta: {
    locale: 'menu.m07test',
    requiresAuth: true,
    order: 99,
    roles: [RoleType.admin],
  },
}
