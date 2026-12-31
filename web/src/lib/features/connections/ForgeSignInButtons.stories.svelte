<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import ForgeSignInButtons from "./ForgeSignInButtons.svelte";

  const { Story } = defineMeta({
    title: "ForgeSignInButtons",
    component: ForgeSignInButtons,
  });
</script>

<!-- Two forges on offer, as the server lists them. -->
<Story
  name="Two forges"
  args={{
    forges: [
      { forge: "github", label: "GitHub", icon: "github" },
      { forge: "forgejo", label: "Forgejo", icon: "forgejo" },
    ],
    onpick: () => {},
  }}
/>

<!-- An icon id the page has no mark for gets the generic key. -->
<Story
  name="Unknown icon"
  args={{
    forges: [{ forge: "forgejo", label: "Forgejo", icon: "something-new" }],
    onpick: () => {},
  }}
/>

<!-- A begin call in flight: every button waits. -->
<Story
  name="Starting"
  args={{
    forges: [
      { forge: "github", label: "GitHub", icon: "github" },
      { forge: "forgejo", label: "Forgejo", icon: "forgejo" },
    ],
    pending: "github",
    onpick: () => {},
  }}
/>
