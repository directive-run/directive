<script setup lang="ts">
import { history } from "@directive-run/core/history";
import { useDirective } from "@directive-run/vue";
import { TestIds } from "../../../../shared/test-ids";
import { testModule } from "../../../../shared/test-module";

const { system, facts, derived, events, dispatch } = useDirective(testModule, {
  facts: ["count", "name"],
  derived: ["doubled"],
  history: history({ maxSnapshots: 50 }),
});
</script>

<template>
  <div>
    <span :data-testid="TestIds.directiveFact">{{ facts.count }}</span>
    <span :data-testid="TestIds.directiveDerived">{{ derived.doubled }}</span>
    <span :data-testid="TestIds.directiveSystem">{{ system ? "valid" : "null" }}</span>
    <button :data-testid="TestIds.btnIncrement" @click="events.increment()">
      inc
    </button>
  </div>
</template>
