<script setup lang="ts">
interface Scenario {
  name: string;
  profit: number;
}

defineProps<{
  address: string;
  scenarios: Scenario[];
}>();
</script>

<template>
  <table class="w-full border-collapse">
    <tr>
      <td class="p-4 text-base text-brand md:text-lg">{{ address }}</td>
    </tr>
    <tr v-for="s in scenarios" :key="s.name">
      <td
        class="p-2 text-sm"
        :class="s.profit < 0 ? 'text-red-700' : 'text-slate-800'"
      >
        {{ s.name }}: {{ s.profit }}
      </td>
    </tr>
  </table>
</template>
