import { StoryIcon, type IconName } from "../../../storybook/icon";
import type { Meta, StoryObj } from "@storybook/html-vite";
import type { Children } from "elements-kit/jsx-runtime";
import { effect, effectScope } from "elements-kit/signals";

import { fromEvent, sync } from "../../utilities/event-driven";
import "../../utilities/dom-lifecycle";
import "../avatar/avatar.css";
import "../button/button.css";
import "../card/card.css";
import "../group/group.css";
import "../item/item.css";
import "../segmented-control/segmented-control.css";
import "../text-input/text-input.css";
import "../toggle/toggle.css";
import "./toolbar.css";
import { onCleanup } from "@/signals";

type Variant = "surface" | "soft" | "clean";

interface Args {
  /** data-variant of the screen's bars */
  variant: Variant;
  /** theme radius (Theme controls): pill by default */
  radius?: "none" | "small" | "medium" | "large" | "pill";
  /** data-size of the large title */
  titleSize?: "1" | "2" | "3";
}

/**
 * Writes raw scroll (px) as --scroll-y on the bars and the large title under `host`; toolbar.css turns it
 * into progress. Only they read it: set on `host` (e.g. <html>) it would restyle the whole page every frame.
 */
function driveScroll(host: HTMLElement, y: () => number, end: () => number) {
  const targets = [
    ...host.querySelectorAll<HTMLElement>(
      ".x-toolbar:not(.x-toolbar .x-toolbar), .x-large-title",
    ),
  ];
  const barTitle = host.querySelector<HTMLElement>(
    '.x-toolbar:not([data-position="bottom"]) [data-title]',
  );
  const hasLargeTitle = host.querySelector(".x-large-title") !== null;
  const bottom = [
    ...host.querySelectorAll<HTMLElement>(
      '.x-toolbar[data-position="bottom"]:not(.x-toolbar .x-toolbar)',
    ),
  ];

  effect(() => {
    const value = `${y()}px`;
    for (const target of targets) target.style.setProperty("--scroll-y", value);
    // expanded: large title is the heading, bar title stays silent
    barTitle?.toggleAttribute("aria-hidden", hasLargeTitle && y() <= 0);
  });
  effect(() => {
    const value = `${end()}px`;
    for (const bar of bottom) bar.style.setProperty("--scroll-y-end", value);
  });
  onCleanup(() => {
    for (const target of targets) target.style.removeProperty("--scroll-y");
    for (const bar of bottom) bar.style.removeProperty("--scroll-y-end");
  });
}

/** the distance left to scroll the page */
const pageEnd = () =>
  document.documentElement.scrollHeight - window.innerHeight - window.scrollY;

// ── Building blocks ──────────────────────────────────────────────────────────

const ICONS = {
  search: "search",
  more: "more_horiz",
  share: "share",
  compose: "edit_square",
  filter: "filter_list",
  home: "home",
  library: "local_library",
  profile: "person",
  video: "videocam",
  pen: "edit",
  text: "title",
  shapes: "shapes",
} as const;

/** clean/soft bars float their controls */
const floats = (variant: Variant) => variant !== "surface";

/** Material Symbols use a 24px box for toolbar controls. */
const Icon = (props: { name: IconName }) => (
  <StoryIcon name={props.name} size="24px" />
);

/** clean/soft: borderless, the capsule is its box · surface: text, bleeds to the bar's padding */
/** clean/soft capsules hold size-3 controls (40px buttons, 48px capsules); surface bars size 2 */
const controlSize = (variant: Variant) => "2";

const buttonVariant = (variant: Variant) =>
  floats(variant) ? "borderless" : "text";

const IconButton = (props: {
  label: string;
  name: IconName;
  variant: Variant;
}) => (
  <button
    class:unset
    class:x-button
    data-variant={buttonVariant(props.variant)}
    data-size={controlSize(props.variant)}
    data-icon=""
    aria-label={props.label}
  >
    <Icon name={props.name} />
  </button>
);

const TextButton = (props: {
  label: string;
  name?: IconName;
  variant: Variant;
}) => (
  <button
    class:unset
    class:x-button
    data-variant={buttonVariant(props.variant)}
    data-size={controlSize(props.variant)}
  >
    {props.name ? <Icon name={props.name} /> : null}
    {props.label}
  </button>
);

/** data-back: a text-height chevron. With a label its glyph is flush (lines up with the title); alone, centered. */
const BackButton = (props: {
  label: string;
  variant: Variant;
  showLabel?: boolean;
}) =>
  props.showLabel ? (
    <button
      class:unset
      class:x-button
      data-variant={buttonVariant(props.variant)}
      data-size={controlSize(props.variant)}
      data-back=""
    >
      <StoryIcon name="arrow_back_ios" />
      {props.label}
    </button>
  ) : (
    <button
      class:unset
      class:x-button
      data-variant={buttonVariant(props.variant)}
      data-size={controlSize(props.variant)}
      data-back=""
      data-icon=""
      aria-label={props.label}
    >
      <StoryIcon name="arrow_back_ios_new" />
    </button>
  );

/** Buttons that belong together: a material capsule in clean/soft bars, a plain wrapper in surface. */
const Group = (props: {
  variant: Variant;
  label?: string;
  /** a rail's capsule: a column */
  vertical?: boolean;
  children?: Children;
}) =>
  floats(props.variant) ? (
    <div
      class:x-group
      data-variant="material"
      data-orientation={props.vertical ? "vertical" : undefined}
      role={props.label ? "group" : undefined}
      aria-label={props.label}
    >
      {props.children}
    </div>
  ) : (
    <div role={props.label ? "group" : undefined} aria-label={props.label}>
      {props.children}
    </div>
  );

const Title = (props: { text: string }) => (
  <span data-title="">{props.text}</span>
);

/** The search field is size 3 in every bar; the bar holding it takes the same data-size. */
const SEARCH_SIZE = "2";

/** Floating: a soft field inside a material group, which is its background. */
const Search = (props: { placeholder: string; variant: Variant }) => {
  const floating = floats(props.variant);
  const field = (
    <div
      class:x-text-input
      data-variant={floating ? "soft" : "surface"}
      data-size={SEARCH_SIZE}
    >
      {/* affix: text-input pads non-input children, so the icon needs its own wrapper */}
      <span>
        <Icon name={ICONS.search} />
      </span>
      <input
        class:unset
        type="search"
        placeholder={props.placeholder}
        aria-label={props.placeholder}
      />
    </div>
  );
  return floating ? <Group variant={props.variant}>{field}</Group> : field;
};

let segmentedId = 0;

const Segmented = (props: {
  label: string;
  options: string[];
  variant: Variant;
  size?: "1" | "2" | "3";
  separators?: "none";
}) => {
  const name = `toolbar-seg-${segmentedId++}`;
  const floating = floats(props.variant);
  const control = (
    <div
      class:unset
      class:x-segmented-control
      data-variant={floating ? "soft" : "surface"}
      data-size={props.size ?? "2"}
      data-separators={props.separators}
      data-accent="neutral"
      role="radiogroup"
      aria-label={props.label}
    >
      {props.options.map((option, i) => (
        <label>
          <input
            type="radio"
            name={name}
            value={option}
            checked={i === 0 || undefined}
          />
          <span>{option}</span>
        </label>
      ))}
    </div>
  );
  // floating: a soft control inside a material group, which is its track
  return floating ? <Group variant={props.variant}>{control}</Group> : control;
};

const TABS = [
  ["Home", ICONS.home],
  ["Search", ICONS.search],
  ["Library", ICONS.library],
  ["Profile", ICONS.profile],
] as const;

/** Tab bar: a stacked segmented control. */
const Tabs = (props: { variant: Variant }) => {
  const name = `toolbar-tabs-${segmentedId++}`;
  const floating = floats(props.variant);
  const control = (
    <div
      class:unset
      class:x-segmented-control
      data-variant={floating ? "soft" : "surface"}
      data-size="2"
      data-layout="stacked"
      data-separators="none"
      data-accent="neutral"
      role="radiogroup"
      aria-label="Sections"
    >
      {TABS.map(([label, d], i) => (
        <label>
          <input
            type="radio"
            name={name}
            value={label.toLowerCase()}
            checked={i === 0 || undefined}
          />
          <Icon name={d} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
  return floating ? <Group variant={props.variant}>{control}</Group> : control;
};

/** Regular content under the large title (search, filter); scrolls with the list. */
const Controls = (props: { children?: Children }) => (
  <div style="display:grid;padding:var(--space-2) var(--space-4)">
    {props.children}
  </div>
);

/** List rows; colored swatches show what translucent bars let through. */
/** Drawing tools, one at a time (radios sharing a name), in a group. */
const Tools = (props: { variant: Variant; vertical?: boolean }) => {
  const name = `toolbar-tool-${segmentedId++}`;
  return (
    <Group variant={props.variant} label="Tools" vertical={props.vertical}>
      {(
        [
          ["Pen", ICONS.pen],
          ["Text", ICONS.text],
          ["Shapes", ICONS.shapes],
        ] as const
      ).map(([label, icon], i) => (
        <label
          class:x-toggle
          data-variant="borderless"
          data-size={controlSize(props.variant)}
          data-icon=""
        >
          <input
            type="radio"
            name={name}
            class:unset
            checked={i === 0 || undefined}
            aria-label={label}
          />
          <Icon name={icon} />
        </label>
      ))}
    </Group>
  );
};

const Rows = (props: { items: string[] }) => (
  <ul class:unset role="list">
    {props.items.map((item, i) => (
      <li class:unset class:x-item data-size="2" data-separator>
        <span
          class:x-avatar
          data-size="2"
          data-radius="large"
          aria-hidden="true"
          style={`background:oklch(0.72 0.14 ${(i * 37) % 360})`}
        />
        <div class:x-item-content>
          <span class:x-item-title>
            {item}
          </span>
        </div>
      </li>
    ))}
  </ul>
);

/**
 * The page scrolls, as in an app on a phone: the list runs under the browser's bars and the safe areas,
 * and --scroll-y lives on <html>. The screen is at least the viewport tall, so a bottom bar sits at the bottom.
 */
function Screen(props: { variant?: Variant; children?: Children }) {
  let stop: (() => void) | undefined;
  return (
    <div class:x-frame style="min-height:100dvh">
      {/* first, so it isn't a sibling after the large title or after a bottom bar */}
      <dom-lifecycle
        onConnect={() => {
          // view timelines drive the collapse in CSS; --scroll-y is the fallback
          if (CSS.supports("animation-timeline: view()")) return;
          stop = effectScope(() => {
            const [y] = sync(fromEvent(window, "scroll"), () => window.scrollY);
            const [end] = sync(fromEvent(window, "scroll"), pageEnd);
            driveScroll(document.documentElement, y, end);
          });
        }}
        onDisconnect={() => stop?.()}
      />
      {props.children}
    </div>
  );
}

const repeat = (items: string[], n: number) =>
  Array.from({ length: n }, (_, i) => items[i % items.length]);

const SETTINGS = [
  "Wi-Fi",
  "Bluetooth",
  "Cellular",
  "Personal Hotspot",
  "Notifications",
  "Sounds & Haptics",
  "Focus",
  "Screen Time",
  "General",
  "Control Center",
  "Display & Brightness",
  "Home Screen",
  "Accessibility",
  "Wallpaper",
  "Siri & Search",
  "Face ID & Passcode",
  "Emergency SOS",
  "Battery",
  "Privacy & Security",
  "App Store",
  "Wallet",
  "Passwords",
  "Mail",
  "Contacts",
  "Calendar",
  "Notes",
  "Reminders",
  "Messages",
  "Phone",
  "Safari",
];

const MAIL = repeat(
  ["Apple", "Figma", "GitHub", "Linear", "Mom", "Stripe", "Vercel", "Notion"],
  30,
);

const NOTES = repeat(
  [
    "Groceries",
    "Trip to Lisbon",
    "Book list",
    "Standup notes",
    "Gift ideas",
    "Recipes",
  ],
  30,
);

const MESSAGES = repeat(
  [
    "Morning!",
    "Shipped the fix",
    "Review when you can",
    "Lunch?",
    "On my way",
    "👍",
  ],
  30,
);

const DAYS = repeat(
  ["Today", "Yesterday", "Saturday", "Friday", "Last week"],
  30,
);

// ── Meta ─────────────────────────────────────────────────────────────────────

const meta = {
  title: "UI/Toolbar",
  argTypes: {
    variant: {
      control: "inline-radio",
      options: ["surface", "soft", "clean"],
      description:
        "surface: material bar + hairline · clean: no bar, material controls · soft: clean + gradient blur edge",
    },
    titleSize: {
      control: "inline-radio",
      options: ["1", "2", "3"],
      description: "large title data-size: 24 · 28 · 35px",
    },
  },
  args: { variant: "surface", radius: "pill", titleSize: "2" },
  // edge to edge, so a story opened on a phone is the screen
  parameters: { layout: "fullscreen" },
} satisfies Meta<Args>;

export default meta;
type Story = StoryObj<Args>;

// ── Examples ─────────────────────────────────────────────────────────────────

/** Large title first, then the search bar: the title scrolls away, the search pins at the top. */
export const Settings: Story = {
  render: (args) => (
    <Screen variant={args.variant}>
      <h1 class:x-large-title data-size={args.titleSize}>
        Settings
      </h1>
      <header
        class:x-toolbar
        data-variant={args.variant}
        data-size={SEARCH_SIZE}
      >
        <Search placeholder="Search" variant={args.variant} />
      </header>
      <div>
        <Rows items={SETTINGS} />
      </div>
    </Screen>
  ),
};

/** Back + title + action, a segmented filter under the large title, a status bottom bar. */
export const Inbox: Story = {
  render: (args) => (
    <Screen variant={args.variant}>
      <header
        class:x-toolbar
        data-variant={args.variant}
        data-size={controlSize(args.variant)}
      >
        <Group variant={args.variant}>
          <BackButton variant={args.variant} label="Mailboxes" showLabel />
        </Group>
        <Title text="Inbox" />
        <Group variant={args.variant}>
          <TextButton variant={args.variant} label="Edit" />
        </Group>
      </header>
      <h1 class:x-large-title data-size={args.titleSize}>
        Inbox
      </h1>
      <div>
        <Controls>
          <Segmented
            label="Filter"
            options={["All", "Unread", "Flagged"]}
            variant="surface"
          />
        </Controls>
        <Rows items={MAIL} />
      </div>
      <footer
        class:x-toolbar
        data-position="bottom"
        data-variant={args.variant}
        data-size={controlSize(args.variant)}
      >
        <Group variant={args.variant}>
          <IconButton
            variant={args.variant}
            label="Filter"
            name={ICONS.filter}
          />
        </Group>
        <Title text="Updated just now" />
        <Group variant={args.variant}>
          <IconButton
            variant={args.variant}
            label="Compose"
            name={ICONS.compose}
          />
        </Group>
      </footer>
    </Screen>
  ),
};

/** A list with floating capsules: search and compose at the bottom. */
export const Notes: Story = {
  args: { variant: "soft" },
  render: (args) => (
    <Screen variant={args.variant}>
      <header
        class:x-toolbar
        data-variant={args.variant}
        data-size={controlSize(args.variant)}
      >
        <Group variant={args.variant}>
          <BackButton variant={args.variant} label="Folders" />
        </Group>
        <Group variant={args.variant}>
          <IconButton variant={args.variant} label="Share" name={ICONS.share} />
          <IconButton variant={args.variant} label="More" name={ICONS.more} />
        </Group>
      </header>
      <h1 class:x-large-title data-size={args.titleSize}>
        Notes
      </h1>
      <div>
        <Rows items={NOTES} />
      </div>
      <footer
        class:x-toolbar
        data-position="bottom"
        data-variant={args.variant}
        data-size={SEARCH_SIZE}
      >
        <Search placeholder="Search notes" variant={args.variant} />
        <Group variant={args.variant}>
          <IconButton
            variant={args.variant}
            label="New note"
            name={ICONS.compose}
          />
        </Group>
      </footer>
    </Screen>
  ),
};

/** Bar only; a segmented control is the whole bottom bar. */
export const Photos: Story = {
  parameters: { controls: { exclude: ["titleSize"] } },
  args: { variant: "soft" },
  render: (args) => (
    <Screen variant={args.variant}>
      <header
        class:x-toolbar
        data-variant={args.variant}
        data-size={controlSize(args.variant)}
      >
        <Title text="Library" />
        <Group variant={args.variant}>
          <TextButton variant={args.variant} label="Select" />
        </Group>
      </header>
      <div>
        <Rows items={DAYS} />
      </div>
      <footer
        class:x-toolbar
        data-position="bottom"
        data-variant={args.variant}
        data-size="2"
      >
        <Segmented
          label="Group by"
          options={["Years", "Months", "All"]}
          variant={args.variant}
          size="2"
          separators="none"
        />
      </footer>
    </Screen>
  ),
};

/** A stacked segmented control as the bottom tab bar. */
export const TabBar: Story = {
  args: { variant: "soft" },
  render: (args) => (
    <Screen variant={args.variant}>
      <header
        class:x-toolbar
        data-variant={args.variant}
        data-size={controlSize(args.variant)}
      >
        <Title text="Library" />
      </header>
      <h1 class:x-large-title data-size={args.titleSize}>
        Library
      </h1>
      <div>
        <Rows items={NOTES} />
      </div>
      <footer
        class:x-toolbar
        data-position="bottom"
        data-variant={args.variant}
        data-size="2"
      >
        {/* the bar matches its tabs (a size-2 segmented control), so the capsule fills its row */}
        <Tabs variant={args.variant} />
      </footer>
    </Screen>
  ),
};

const RAIL: { label: string; name: IconName }[] = [
  { label: "Home", name: "home" },
  { label: "Library", name: "local_library" },
  { label: "Videos", name: "videocam" },
];

/** A stacked-icon link; the current one is soft, the rest borderless and neutral. */
const RailLink = (props: { label: string; name: IconName; current?: boolean }) => (
  <a
    class:unset
    class:x-button
    href="#"
    data-layout="stacked-icon"
    data-size="2"
    data-variant={props.current ? "soft" : "borderless"}
    data-accent={props.current ? undefined : "neutral"}
    aria-current={props.current ? "page" : undefined}
  >
    <Icon name={props.name} />
    <span>{props.label}</span>
  </a>
);

/**
 * A side rail (data-position="start"). The page lays it out: a flex row stretches it to the row's
 * height, and the content beside it scrolls, with its own top bar. clean / soft: each region is a
 * material capsule.
 */
export const Rail: Story = {
  parameters: { controls: { exclude: ["titleSize"] } },
  render: (args) => (
    <div style="display:flex; block-size:100dvh">
      <nav
        class:x-toolbar
        data-position="start"
        data-variant={args.variant}
        aria-label="Main"
      >
        <Group variant={args.variant} vertical>
          {RAIL.map((item, i) => (
            <RailLink label={item.label} name={item.name} current={i === 0} />
          ))}
        </Group>
        <Group variant={args.variant} vertical>
          <RailLink label="Profile" name="person" />
        </Group>
      </nav>
      <div class:x-frame style="flex:1; min-inline-size:0; overflow:auto">
        <header
          class:x-toolbar
          data-variant={args.variant}
          data-size={controlSize(args.variant)}
        >
          <Title text="Library" />
        </header>
        <div>
          <Rows items={NOTES} />
        </div>
      </div>
    </div>
  ),
};

/**
 * Tools down the side, under a top bar that spans the width; nothing scrolls under that bar, so it
 * is always revealed.
 */
export const ToolRail: Story = {
  parameters: { controls: { exclude: ["titleSize"] } },
  args: { variant: "soft" },
  render: (args) => (
    <div style="display:flex; flex-direction:column; block-size:100dvh">
      <header
        class:x-toolbar
        data-variant={args.variant}
        data-size={controlSize(args.variant)}
        data-reveal="always"
      >
        <Group variant={args.variant}>
          <BackButton variant={args.variant} label="Back" />
        </Group>
        <Title text="Q3 Report" />
        <div />
      </header>
      <div style="display:flex; flex:1; min-block-size:0">
        <nav
          class:x-toolbar
          data-position="start"
          data-variant={args.variant}
          aria-label="Tools"
        >
          <Tools variant={args.variant} vertical />
          <Group variant={args.variant} vertical>
            <IconButton variant={args.variant} label="Share" name={ICONS.share} />
            <IconButton variant={args.variant} label="More" name={ICONS.more} />
          </Group>
        </nav>
        <div style="flex:1; min-inline-size:0; overflow:auto">
          <Rows items={NOTES} />
        </div>
      </div>
    </div>
  ),
};

/** A compose button in its own row, grouped with the bottom bar. */
export const Mail: Story = {
  args: { variant: "soft" },
  render: (args) => (
    <Screen variant={args.variant}>
      <header
        class:x-toolbar
        data-variant={args.variant}
        data-size={controlSize(args.variant)}
      >
        <Title text="Mail" />
        <Group variant={args.variant}>
          <TextButton variant={args.variant} label="Edit" />
        </Group>
      </header>
      <h1 class:x-large-title data-size={args.titleSize}>
        Mail
      </h1>
      <div>
        <Rows items={MAIL} />
      </div>
      <footer
        class:x-toolbar
        data-position="bottom"
        data-variant={args.variant}
        data-size={controlSize(args.variant)}
      >
        {/* FAB row: an empty start region puts the button at the end */}
        <div class:x-toolbar>
          <div />
          <Group variant={args.variant}>
            <IconButton
              variant={args.variant}
              label="Compose"
              name={ICONS.compose}
            />
          </Group>
        </div>
        <div class:x-toolbar>
          <Group variant={args.variant}>
            <IconButton
              variant={args.variant}
              label="Filter"
              name={ICONS.filter}
            />
          </Group>
          <Title text="Updated just now" />
          <Group variant={args.variant}>
            <IconButton
              variant={args.variant}
              label="Search"
              name={ICONS.search}
            />
          </Group>
        </div>
      </footer>
    </Screen>
  ),
};

/** A grouped top bar: the title row and the search row stick as one. */
export const Files: Story = {
  parameters: { controls: { exclude: ["titleSize"] } },
  args: { variant: "soft" },
  render: (args) => (
    <Screen variant={args.variant}>
      <header
        class:x-toolbar
        data-variant={args.variant}
        data-size={SEARCH_SIZE}
      >
        <div class:x-toolbar>
          <Group variant={args.variant}>
            <BackButton variant={args.variant} label="Browse" />
          </Group>
          <Title text="Recents" />
          <Group variant={args.variant}>
            <IconButton variant={args.variant} label="More" name={ICONS.more} />
          </Group>
        </div>
        <div class:x-toolbar>
          <Search placeholder="Search files" variant={args.variant} />
        </div>
      </header>
      <div>
        <Rows items={NOTES} />
      </div>
    </Screen>
  ),
};

/** No bar: a large title with an avatar that scrolls away. */
export const Today: Story = {
  parameters: { controls: { exclude: ["variant", "titleSize"] } },
  render: () => (
    <Screen>
      <div class:x-large-title>
        <h1 data-title="">Today</h1>
        {/* display:flex drops the inline line box, so the row stays one title line tall */}
        <button class:unset aria-label="Profile" style="display:flex">
          <span class:x-avatar data-size="2" data-variant="soft">
            <span class:x-avatar-fallback>AK</span>
          </span>
        </button>
      </div>
      <div>
        <Rows items={NOTES} />
      </div>
    </Screen>
  ),
};

/** Material-like: title next to back, icon actions, no large title. */
export const Chat: Story = {
  parameters: { controls: { exclude: ["titleSize"] } },
  render: (args) => (
    <Screen variant={args.variant}>
      <header
        class:x-toolbar
        data-variant={args.variant}
        data-size={controlSize(args.variant)}
      >
        <div>
          <Group variant={args.variant}>
            <BackButton variant={args.variant} label="Back" />
          </Group>
          <Title text="Design Team" />
        </div>
        <Group variant={args.variant}>
          <IconButton
            variant={args.variant}
            label="Video call"
            name={ICONS.video}
          />
          <IconButton variant={args.variant} label="More" name={ICONS.more} />
        </Group>
      </header>
      <div>
        <Rows items={MESSAGES} />
      </div>
    </Screen>
  ),
};

/** Item groupings: [back title] … [tools] … [share more]. */
export const Editor: Story = {
  parameters: { controls: { exclude: ["titleSize"] } },
  args: { variant: "soft" },
  render: (args) => (
      <Screen variant={args.variant}>
        <header
          class:x-toolbar
          data-variant={args.variant}
          data-size={controlSize(args.variant)}
        >
          <div>
            <Group variant={args.variant}>
              <BackButton variant={args.variant} label="Back" />
            </Group>
            <Title text="Q3 Report" />
          </div>
          <Tools variant={args.variant} />
          <Group variant={args.variant}>
            <IconButton
              variant={args.variant}
              label="Share"
              name={ICONS.share}
            />
            <IconButton variant={args.variant} label="More" name={ICONS.more} />
          </Group>
        </header>
        <div>
          <Rows items={NOTES} />
        </div>
      </Screen>
  ),
};

/** The page scrolls: bar nested in the app (main > section), --scroll-y lives on <html>. */
export const PageScroll: Story = {
  parameters: { layout: "fullscreen" },
  render: (args) => {
    let stop: (() => void) | undefined;
    return (
      <main>
        <section>
          <h1 class:x-large-title data-size={args.titleSize}>
            Settings
          </h1>
          <header
            class:x-toolbar
            data-variant={args.variant}
            data-size={SEARCH_SIZE}
          >
            <Search placeholder="Search" variant={args.variant} />
          </header>
          <div>
            <Rows items={repeat(SETTINGS, 60)} />
          </div>
        </section>
        <dom-lifecycle
          onConnect={() => {
            // view timelines drive the collapse in CSS; --scroll-y is the fallback
            if (CSS.supports("animation-timeline: view()")) return;
            stop = effectScope(() => {
              const [y] = sync(
                fromEvent(window, "scroll"),
                () => window.scrollY,
              );
              const [end] = sync(fromEvent(window, "scroll"), pageEnd);
              driveScroll(document.documentElement, y, end);
            });
          }}
          onDisconnect={() => stop?.()}
        />
      </main>
    );
  },
};

/** A dialog: data-inset bars in a card; the card drops its padding on their edges. */
export const Dialog: Story = {
  parameters: { controls: { exclude: ["variant", "titleSize"] } },
  render: () => (
    <div
      class:x-card
      class:x-frame
      role="dialog"
      aria-labelledby="dialog-title"
      data-variant="elevated"
      data-size="2"
      style="inline-size: min(360px, 100%)"
    >
      <header class:x-toolbar data-inset="top" data-size="2">
        <span data-title data-align="start" id="dialog-title">
          Delete “Q3 report”?
        </span>
      </header>
      <p style="margin: 0; color: var(--neutral-11)">
        It moves to Trash for 30 days, then it's gone for good.
      </p>
      <footer
        class:x-toolbar
        data-inset="bottom"
        data-position="bottom"
        data-size="2"
      >
        <div style="justify-self: end">
          <button
            class:unset
            class:x-button
            data-variant="soft"
            data-accent="neutral"
          >
            Cancel
          </button>
          <button
            class:unset
            class:x-button
            data-variant="solid"
            data-accent="crimson"
          >
            Delete
          </button>
        </div>
      </footer>
    </div>
  ),
};

/** A long dialog: the card can't scroll itself, so a data-inset="fill" scroller holds the bars and
 *  the body. The header's background fades in once the body scrolls under it. */
export const DialogScroll: Story = {
  parameters: { controls: { exclude: ["variant", "titleSize"] } },
  render: () => (
    <div
      class:x-card
      role="dialog"
      aria-labelledby="terms-title"
      data-variant="elevated"
      data-size="2"
      style="inline-size: min(360px, 100%)"
    >
      {/* scroll timelines drive the reveal in CSS; without them (Firefox), --scroll-y and --scroll-y-end from the scroller */}
      <dom-lifecycle
        onConnect={(el: HTMLElement) => {
          if (CSS.supports("animation-timeline: view()")) return;
          const scroller = el.nextElementSibling as HTMLElement;
          const [y] = sync(
            fromEvent(scroller, "scroll"),
            () => scroller.scrollTop,
          );
          const [end] = sync(
            fromEvent(scroller, "scroll"),
            () =>
              scroller.scrollHeight -
              scroller.clientHeight -
              scroller.scrollTop,
          );
          driveScroll(scroller, y, end);
        }}
      />
      <div
        class:x-frame
        data-inset="fill"
        style="max-block-size: 360px; overflow: auto; overscroll-behavior: contain"
      >
        <header class:x-toolbar data-size="2">
          <span data-title data-align="start" id="terms-title">
            Terms of service
          </span>
        </header>
        <div style="padding-inline: var(--card-padding); color: var(--neutral-11)">
          {Array.from({ length: 8 }, (_, i) => (
            <p style="margin: 0 0 12px">
              {i + 1}. You keep the rights to everything you upload. We store it
              only to run the service, and delete it when you delete your
              account.
            </p>
          ))}
        </div>
        <footer class:x-toolbar data-position="bottom" data-size="2">
          <div style="justify-self: end">
            <button
              class:unset
              class:x-button
              data-variant="soft"
              data-accent="neutral"
            >
              Decline
            </button>
            <button class:unset class:x-button data-variant="solid">
              Accept
            </button>
          </div>
        </footer>
      </div>
    </div>
  ),
};
