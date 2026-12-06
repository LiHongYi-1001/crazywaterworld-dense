// src/ui/console.tsx
import * as React12 from "react";
import { renderToStaticMarkup as renderToStaticMarkup4 } from "react-dom/server";

// src/ui/button.tsx
import * as React from "react";
import { cva } from "class-variance-authority";

// src/ui/utils.ts
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// src/ui/button.tsx
import * as Slot from "@radix-ui/react-slot";
var buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-all outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive: "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40",
        outline: "border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        link: "text-primary underline-offset-4 hover:underline"
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-md px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9",
        "icon-xs": "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8",
        "icon-lg": "size-10"
      }
    },
    defaultVariants: {
      variant: "default",
      size: "default"
    }
  }
);
function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}) {
  const Comp = asChild ? Slot.Root : "button";
  return /* @__PURE__ */ React.createElement(
    Comp,
    {
      "data-slot": "button",
      "data-variant": variant,
      "data-size": size,
      className: cn(buttonVariants({ variant, size, className })),
      ...props
    }
  );
}

// src/ui/card.tsx
import * as React2 from "react";
function Card({ className, ...props }) {
  return /* @__PURE__ */ React2.createElement(
    "div",
    {
      "data-slot": "card",
      className: cn(
        "flex flex-col gap-6 rounded-xl border bg-card py-6 text-card-foreground shadow-sm",
        className
      ),
      ...props
    }
  );
}
function CardHeader({ className, ...props }) {
  return /* @__PURE__ */ React2.createElement(
    "div",
    {
      "data-slot": "card-header",
      className: cn(
        "@container/card-header grid auto-rows-min items-start gap-2 px-6 has-data-[slot=card-action]:grid-cols-[1fr_auto] [.border-b]:pb-6",
        className
      ),
      ...props
    }
  );
}
function CardTitle({ className, ...props }) {
  return /* @__PURE__ */ React2.createElement(
    "div",
    {
      "data-slot": "card-title",
      className: cn("leading-none font-semibold", className),
      ...props
    }
  );
}
function CardContent({ className, ...props }) {
  return /* @__PURE__ */ React2.createElement(
    "div",
    {
      "data-slot": "card-content",
      className: cn("px-6", className),
      ...props
    }
  );
}

// src/ui/input.tsx
import * as React3 from "react";
function Input({ className, type, ...props }) {
  return /* @__PURE__ */ React3.createElement(
    "input",
    {
      type,
      "data-slot": "input",
      className: cn(
        "h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30",
        "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
        className
      ),
      ...props
    }
  );
}

// src/ui/switch.tsx
import * as React4 from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
function Switch({
  className,
  size = "default",
  ...props
}) {
  return /* @__PURE__ */ React4.createElement(
    SwitchPrimitive.Root,
    {
      "data-slot": "switch",
      "data-size": size,
      className: cn(
        "peer group/switch inline-flex shrink-0 items-center rounded-full border border-transparent shadow-xs transition-all outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[size=default]:h-[1.15rem] data-[size=default]:w-8 data-[size=sm]:h-3.5 data-[size=sm]:w-6 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input dark:data-[state=unchecked]:bg-input/80",
        className
      ),
      ...props
    },
    /* @__PURE__ */ React4.createElement(
      SwitchPrimitive.Thumb,
      {
        "data-slot": "switch-thumb",
        className: cn(
          "pointer-events-none block rounded-full bg-background ring-0 transition-transform group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 data-[state=checked]:translate-x-[calc(100%-2px)] data-[state=unchecked]:translate-x-0 dark:data-[state=checked]:bg-primary-foreground dark:data-[state=unchecked]:bg-foreground"
        )
      }
    )
  );
}

// src/ui/help-tip.tsx
import * as React5 from "react";
function HelpTip({ title, children }) {
  return /* @__PURE__ */ React5.createElement(
    "button",
    {
      type: "button",
      className: "help-tip",
      "data-help-title": title,
      "data-help-text": children,
      "aria-label": title + "\u8BF4\u660E",
      "aria-haspopup": "dialog",
      "aria-controls": "ui-help-popover",
      "aria-expanded": "false"
    },
    /* @__PURE__ */ React5.createElement("span", { "aria-hidden": "true" }, "!")
  );
}

// src/ui/layout.tsx
import * as React9 from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LayoutDashboard, Timer, ContactRound, Gift, Settings, Settings2, SlidersHorizontal, Pencil, Trash2, ArrowLeftRight, Play, Pause, Copy, Search, Zap, ListPlus, Eye, Save } from "lucide-react";

// src/ui/badge.tsx
import * as React6 from "react";
import { cva as cva2 } from "class-variance-authority";
import * as Slot2 from "@radix-ui/react-slot";
var badgeVariants = cva2(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary: "bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive: "bg-destructive text-white focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40 [a&]:hover:bg-destructive/90",
        outline: "border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        ghost: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        link: "text-primary underline-offset-4 [a&]:hover:underline"
      }
    },
    defaultVariants: {
      variant: "default"
    }
  }
);
function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}) {
  const Comp = asChild ? Slot2.Root : "span";
  return /* @__PURE__ */ React6.createElement(
    Comp,
    {
      "data-slot": "badge",
      "data-variant": variant,
      className: cn(badgeVariants({ variant }), className),
      ...props
    }
  );
}

// src/ui/native-select.tsx
import * as React7 from "react";
import { ChevronDownIcon } from "lucide-react";
function NativeSelect({
  className,
  size = "default",
  ...props
}) {
  return /* @__PURE__ */ React7.createElement(
    "div",
    {
      className: "group/native-select relative w-fit has-[select:disabled]:opacity-50",
      "data-slot": "native-select-wrapper"
    },
    /* @__PURE__ */ React7.createElement(
      "select",
      {
        "data-slot": "native-select",
        "data-size": size,
        className: cn(
          "h-9 w-full min-w-0 appearance-none rounded-md border border-input bg-transparent px-3 py-2 pr-9 text-sm shadow-xs transition-[color,box-shadow] outline-none selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed data-[size=sm]:h-8 data-[size=sm]:py-1 dark:bg-input/30 dark:hover:bg-input/50",
          "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
          "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
          className
        ),
        ...props
      }
    ),
    /* @__PURE__ */ React7.createElement(
      ChevronDownIcon,
      {
        className: "pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted-foreground opacity-50 select-none",
        "aria-hidden": "true",
        "data-slot": "native-select-icon"
      }
    )
  );
}

// src/ui/table.tsx
import * as React8 from "react";
function Table({ className, ...props }) {
  return /* @__PURE__ */ React8.createElement(
    "div",
    {
      "data-slot": "table-container",
      className: "relative w-full overflow-x-auto"
    },
    /* @__PURE__ */ React8.createElement(
      "table",
      {
        "data-slot": "table",
        className: cn("w-full caption-bottom text-sm", className),
        ...props
      }
    )
  );
}
function TableHeader({ className, ...props }) {
  return /* @__PURE__ */ React8.createElement(
    "thead",
    {
      "data-slot": "table-header",
      className: cn("[&_tr]:border-b", className),
      ...props
    }
  );
}
function TableBody({ className, ...props }) {
  return /* @__PURE__ */ React8.createElement(
    "tbody",
    {
      "data-slot": "table-body",
      className: cn("[&_tr:last-child]:border-0", className),
      ...props
    }
  );
}
function TableRow({ className, ...props }) {
  return /* @__PURE__ */ React8.createElement(
    "tr",
    {
      "data-slot": "table-row",
      className: cn(
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className
      ),
      ...props
    }
  );
}
function TableHead({ className, ...props }) {
  return /* @__PURE__ */ React8.createElement(
    "th",
    {
      "data-slot": "table-head",
      className: cn(
        "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      ),
      ...props
    }
  );
}
function TableCell({ className, ...props }) {
  return /* @__PURE__ */ React8.createElement(
    "td",
    {
      "data-slot": "table-cell",
      className: cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      ),
      ...props
    }
  );
}

// src/activity-automation.mjs
var ACTIVITY_CATEGORIES = [
  { id: "daily-actions", title: "\u65E5\u5E38\u884C\u52A8" },
  { id: "activity-limited", title: "\u9650\u65F6\u6D3B\u52A8" },
  { id: "activity-periodic", title: "\u5468\u671F\u6027\u6D3B\u52A8" },
  { id: "activity-permanent", title: "\u5E38\u9A7B\u6D3B\u52A8" }
];
var adTasks = [
  "adShop",
  "afkAd",
  "heroAdRecruit",
  "antiqueAdRecruit",
  "adSpeedUpProduce",
  "adSpeedUpBuilding",
  "adSpeedUpMuseum",
  "trialAdSweep",
  "compassAdGift"
];
var ACTIVITY_AUTOMATION = [
  { key: "snap", id: "snap", category: "activity-limited", label: "\u6C34\u4E16\u754C\u724C", tasks: ["snap.enabled", "snapPass"] },
  { key: "river", id: "snowball", category: "activity-limited", label: "\u8D70\u6C5F\u8E0F\u6D6A", tasks: ["snowball.enabled", "snowballPlay", "riverScore", "riverPass", "riverHelp"] },
  { key: "ultra", id: "ultra", category: "activity-limited", label: "\u6781\u9650\u8BD5\u70BC", tasks: ["ultra.enabled"] },
  { key: "catcher", id: "catcher", category: "activity-limited", label: "\u6D77\u5E95\u635E\u6708", tasks: ["catcher.enabled", "catcherPass"] },
  { key: "blindBox", id: "blind-box", category: "activity-limited", label: "\u53CC\u8282\u76F2\u76D2", tasks: ["blindBox.enabled"] },
  { key: "linkage", id: "river-series", category: "activity-limited", label: "\u9146\u90FD\u6CD5\u65E8\u4E0E\u8054\u52A8\u6D3B\u52A8", tasks: ["compassSpin", "compassReward", "compassDaily", "compassAdGift", "edict", "edictPass", "evilExpel", "festivalSign", "festivalFreeGift", "festivalActiveRewards"] },
  { key: "beauty", id: "beauty-contest", category: "activity-limited", label: "\u6D77\u4E0A\u98CE\u91C7\u5927\u8D5B", tasks: ["beautyVotes", "beautyGift"] },
  { key: "limitedBoss", id: "limited-boss", category: "activity-limited", label: "\u8FDC\u53E4\u90AA\u9F9F\u5165\u4FB5", tasks: ["limitedBoss.enabled"] },
  { key: "pirateRank", id: "open:3", parent: "daily-events", category: "activity-limited", label: "\u527F\u532A\u699C", tasks: ["pirateRankRewards"] },
  { key: "warRank", id: "open:4", parent: "daily-events", category: "activity-limited", label: "\u6740\u654C\u699C", tasks: ["warRankRewards"] },
  { key: "newbie", id: "newbie", parent: "daily-events", category: "activity-limited", label: "\u65B0\u624B\u4E03\u65E5\u767B\u5F55", tasks: ["newbieLogin"] },
  { key: "skin", id: "skin-event", category: "activity-limited", label: "\u76AE\u80A4\u6D3B\u52A8", tasks: ["welfareSkin"] },
  { key: "churn", id: "return-event", category: "activity-limited", label: "\u56DE\u5F52\uFF0F\u6210\u957F\u52A9\u529B", tasks: ["welfareChurn"], directory: false },
  { key: "merchant", id: "merchant-week", category: "activity-periodic", label: "\u6D77\u5546\u738B", tasks: ["merchantTrade", "merchantRewards"] },
  { key: "weekMerchant", id: "week-merchant", category: "activity-permanent", label: "\u4E0D\u5DEE\u94B1\u5546\u4EBA", tasks: ["weekMerchant.enabled", "weekFactory"] },
  { key: "heroRaid", id: "hero-raid-auto", category: "activity-periodic", label: "\u8D85\u51E1\u82F1\u96C4", tasks: ["heroRaidAuto.enabled"] },
  { key: "military", id: "military-week", category: "activity-permanent", label: "\u519B\u5907\u7ADE\u8D5B", tasks: ["armsRaceRewards", "military.enabled"] },
  { key: "weekPass", id: "week:1", parent: "daily-weekly", category: "activity-periodic", label: "\u52C7\u58EB\u6218\u4EE4", tasks: ["weekPass"] },
  { key: "weekHeroStar", id: "week:3", parent: "daily-weekly", category: "activity-periodic", label: "\u82F1\u96C4\u5347\u661F", tasks: ["weekHeroStar"] },
  { key: "weekLottery", id: "week:4", parent: "daily-weekly", category: "activity-periodic", label: "\u5E78\u8FD0\u8F6C\u76D8", tasks: ["weekGift", "weekTimes", "welfareWheel"] },
  { key: "weekChip", id: "week:6", parent: "daily-weekly", category: "activity-periodic", label: "\u7845\u6676\u8865\u7ED9", tasks: ["welfareChip"] },
  { key: "weekUnique", id: "week:7", parent: "daily-weekly", category: "activity-periodic", label: "\u5E78\u8FD0\u7FFB\u7FFB\u4E50", tasks: [] },
  { key: "league", id: "league-battle", category: "activity-permanent", label: "\u8DE8\u670D\u79EF\u5206\u8D5B", tasks: ["leagueBattle.enabled", "leagueCollect", "leaguePassRewards"], directory: false },
  { key: "trials", id: "trial-auto", category: "daily-actions", label: "\u8BD5\u70BC", tasks: ["trialAuto.enabled", "trialSweep", "trialPaidSweep", "trialAdSweep"], directory: false },
  { key: "adRewards", id: "rewards", category: "daily-actions", label: "\u5E7F\u544A\u5956\u52B1", tasks: adTasks, directory: false }
];
var ACTIVITY_DIRECTORY_CONTROLS = [
  ...ACTIVITY_AUTOMATION,
  { key: "guildShip", id: "guild-ship", category: "activity-periodic", label: "\u8054\u76DF\u5546\u8239", setting: "guildShip.enabled", tasks: ["guildShip.enabled"] }
];
var activityAutomationDefaults = Object.fromEntries(ACTIVITY_AUTOMATION.map((row) => [row.key, true]));
var owners = new Map(ACTIVITY_AUTOMATION.filter((row) => row.key !== "adRewards").flatMap((row) => row.tasks.map((task) => [task, row])));
var masters = new Map(ACTIVITY_AUTOMATION.map((row) => ["activityAutomation." + row.key, row]));
var festivalTypes = new Map([
  [7, ["catcher.enabled", "catcherPass", "activityAutomation.catcher"]],
  [22, ["snap.enabled", "snapPass", "activityAutomation.snap"]],
  [24, ["blindBox.enabled", "activityAutomation.blindBox"]],
  [27, ["snowball.enabled", "snowballPlay", "riverScore", "riverPass", "riverHelp", "activityAutomation.river"]],
  [28, ["compassSpin", "compassReward", "compassDaily", "compassAdGift"]],
  [29, ["edict", "edictPass"]],
  [30, ["evilExpel"]]
].flatMap(([type, tasks]) => tasks.map((task) => [task, type])));

// src/shop-types.mjs
var shopCatalog = [
  { id: "discount", name: "\u6298\u6263" },
  { id: "ad", name: "\u5E7F\u544A" },
  { id: "arena", name: "\u7ADE\u6280\u573A", type: 1 },
  { id: "guild", name: "\u8054\u76DF", type: 2 },
  { id: "shuimu", name: "\u6C34\u59C6", type: 13 },
  { id: "league", name: "\u79EF\u5206\u8D5B", type: 4 },
  { id: "vip", name: "VIP", type: 3 },
  { id: "season", name: "\u8D5B\u5B63", type: 10 }
];
var scheduledShops = shopCatalog.filter((shop) => !["discount", "ad"].includes(shop.id));

// src/menu-navigation.mjs
var extraGroups = {
  "activity-periodic": ["tournament", "season-chest"],
  "activity-permanent": ["expedition", "tasks-rewards", "shop-rewards"]
};
var activityLinks = {
  snap: ["#tab-snap", "\u67E5\u770B\u76D8\u9762"],
  snowball: ["#tab-snowball", "\u67E5\u770B\u76D8\u9762"],
  ultra: ["#config-group-ultra", "\u914D\u7F6E\u6781\u9650\u8BD5\u70BC"],
  "hero-raid-auto": ["#hero-raid-view", "\u524D\u5F80\u526F\u672C"],
  "week-merchant": ["#activities-order", "\u6253\u5F00\u5468\u8BA2\u5355"]
};
var consoleMenu = {
  base: [
    { id: "construction", title: "\u5EFA\u8BBE", groups: ["building"] },
    { id: "production", title: "\u751F\u4EA7", groups: ["factory", "farm", "gather", "forge", "pet"] },
    { id: "events", title: "\u4E8B\u4EF6", groups: ["resident", "cargo", "events"] },
    { id: "foundation", title: "\u57FA\u7840", groups: ["pet-room", "museum", "resources", "gold"] },
    { id: "homeland", title: "\u5BB6\u56ED", groups: ["homeland"] }
  ],
  daily: [
    { id: "daily-actions", title: "\u65E5\u5E38\u884C\u52A8", groups: ["rewards", "daily-actions", "trial-auto", "mainline-auto", "daily-challenges", "pirate-sweep", "daily-other"] },
    { id: "daily-recruit", title: "\u65E5\u5E38\u62DB\u52DF", groups: ["hero-recruit", "antique-recruit"] },
    { id: "guild", title: "\u8054\u76DF\u534F\u4F5C", groups: ["guild-mutual", "guild-recruit", "guild-fort", "guild-tech"] },
    { id: "shop-sweep", title: "\u5546\u5E97\u626B\u8D27", groups: shopCatalog.map((shop) => shop.id + "-shop"), showSubtabs: true },
    ...ACTIVITY_CATEGORIES.filter((category) => category.id !== "daily-actions").map((category) => ({
      ...category,
      groups: [
        ...new Set(ACTIVITY_DIRECTORY_CONTROLS.filter((row) => row.category === category.id).map((row) => row.parent ?? row.id)),
        ...extraGroups[category.id] ?? []
      ]
    }))
  ],
  world: [
    { id: "resource-dispatch", title: "\u8D44\u6E90\u6D3E\u9063", groups: ["chip-mine", "resource-field-upgrade", "treasure"] },
    { id: "task-dispatch", title: "\u4EFB\u52A1\u6D3E\u9063", groups: ["radar", "pirate-hunt"] },
    { id: "activity-dispatch", title: "\u6D3B\u52A8\u6D3E\u9063", groups: ["cityWar", "worldBoss"] },
    { id: "fleet-dispatch", title: "\u8230\u961F\u8C03\u5EA6", groups: ["fleet-dispatch"] }
  ],
  activityNames: {
    "merchant-week": ["\u6D77\u5546\u738B"],
    snap: ["\u6C34\u4E16\u754C\u724C"],
    ultra: ["\u6781\u9650\u8BD5\u70BC"],
    catcher: ["\u6D77\u5E95\u635E\u6708", "\u635E\u6708"],
    "blind-box": ["\u53CC\u8282\u76F2\u76D2", "\u76F2\u76D2"],
    "week-merchant": ["\u4E0D\u5DEE\u94B1\u5546\u4EBA", "\u5468\u8BA2\u5355"],
    "river-series": ["\u9146\u90FD\u6CD5\u65E8", "\u9146\u90FD\u8BE1\u4E8B", "\u9F99\u738B\u7F57\u76D8"],
    snowball: ["\u8D70\u6C5F\u8E0F\u6D6A"],
    "military-week": ["\u519B\u5907\u7ADE\u8D5B"],
    "beauty-contest": ["\u6D77\u4E0A\u98CE\u91C7\u5927\u8D5B"],
    "limited-boss": ["\u8FDC\u53E4\u90AA\u9F9F\u5165\u4FB5"]
  },
  activityLinks,
  manual: {
    homeland: ["resources", "homeland", "homeland-title", "\u624B\u52A8\u5BB6\u56ED"],
    "pet-room": ["resources", "manual", "tab-manual", "\u57FA\u5730\u4E00\u89C8"],
    "resource-field-upgrade": ["resources", "manual", "resource-field-upgrade-refresh", "\u8D44\u6E90\u7530\u65B9\u6848"],
    "guild-mutual": ["resources", "guild", "guild-aid-view", "\u8054\u76DF\u6C42\u52A9"],
    "guild-ship": ["resources", "guild", "guild-ship-view", "\u8054\u76DF\u5546\u8239"],
    "guild-recruit": ["resources", "guild", "guild-cooperation-links", "\u8054\u76DF\u9875\u9762"],
    "guild-fort": ["resources", "guild", "guild-cooperation-links", "\u8054\u76DF\u9875\u9762"],
    "guild-tech": ["resources", "guild", "guild-tech-view", "\u8054\u76DF\u79D1\u6280"],
    "mainline-auto": ["resources", "stages", "manual-mainline", "\u624B\u52A8\u63A8\u5173"],
    "pirate-hunt": ["resources", "stages", "manual-pirate-hunt", "\u6D77\u76D7\u9996\u6740"],
    "daily-actions": ["resources", "dailies", "dailies-plan", "\u6BCF\u65E5\u4EFB\u52A1"],
    "trial-auto": ["resources", "stages", "trial-view", "\u624B\u52A8\u8BD5\u70BC"],
    "daily-challenges": ["resources", "stages", "trial-view", "\u624B\u52A8\u626B\u8361"],
    "hero-raid-auto": ["resources", "stages", "hero-raid-view", "\u9650\u65F6\u82F1\u96C4\u526F\u672C"],
    "week-merchant": ["resources", "dailies", "activities-order", "\u5468\u8BA2\u5355"],
    snap: ["resources", "snap", "snap-board", "\u6C34\u4E16\u754C\u724C\u76D8\u9762"],
    snowball: ["resources", "snowball", "snowball-view", "\u8D70\u6C5F\u8E0F\u6D6A\u76D8\u9762"],
    "hero-extra": ["resources", "heroes", "equipment-view", "\u82F1\u96C4\u4E0E\u88C5\u5907"],
    "appoint-activity": ["resources", "heroes", "appoint-run", "\u82F1\u96C4\u4EFB\u547D"]
  },
  aliases: {
    homeland: "\u5DE5\u574A \u5408\u6210 \u5BB6\u56ED\u5E01 \u514D\u8D39\u4F53\u529B \u8BA2\u5355 \u79D1\u6280 \u6253\u626B",
    "mainline-auto": "\u95EF\u5173 \u4E3B\u7EBF \u81EA\u52A8\u63A8\u5173 \u4E3B\u7EBF\u968F\u6302\u673A\u6311\u6218",
    "trial-auto": "\u8BD5\u70BC\u5E38\u9A7B\u63A8\u5173",
    "daily-challenges": "\u6311\u6218\u4E0E\u626B\u8361",
    "resource-field-upgrade": "\u8D44\u6E90\u7530\u66F4\u65B0",
    "guild-mutual": "\u5F53\u5B63\u6750\u6599 \u5E38\u9A7B\u4E92\u52A9 \u5355\u6B21\u4E92\u8D60 \u8054\u76DF\u6C42\u52A9",
    "week-merchant": "\u5468\u8BA2\u5355 \u81EA\u52A8\u4EA4\u5355",
    "river-series": "\u9146\u90FD\u6CD5\u65E8 \u9146\u90FD\u8BE1\u4E8B \u9A71\u90AA\u9664\u795F \u9F99\u738B\u7F57\u76D8 \u8D21\u54C1 \u8054\u52A8",
    "catcher": "\u635E\u6708 \u7269\u7406\u95EF\u5173 \u4E09\u661F\u626B\u8361",
    "hero-raid-auto": "\u9650\u65F6\u82F1\u96C4\u6D3B\u52A8 \u8D85\u51E1\u82F1\u96C4",
    "daily-weekly": "\u52C7\u58EB\u6218\u4EE4 \u82F1\u96C4\u5347\u661F \u5E78\u8FD0\u8F6C\u76D8 \u7845\u6676\u8865\u7ED9 \u5E78\u8FD0\u7FFB\u7FFB\u4E50",
    "daily-events": "\u527F\u532A\u699C \u6740\u654C\u699C \u65B0\u624B\u4E03\u65E5\u767B\u5F55",
    "return-event": "\u56DE\u5F52\u6D3B\u52A8 \u6210\u957F\u52A9\u529B",
    "limited-boss": "\u8FDC\u53E4\u90AA\u9F9F \u5C3E\u5200\u9996\u9886 \u673A\u68B0\u86DE\u8753",
    "chip-mine": "\u7A7A\u77FF \u77FF\u6218 \u62A2\u5360 \u8FFD\u8E2A",
    "hero-extra": "\u5FBD\u7AE0 \u4E13\u6B66 \u88C5\u5907 \u6280\u80FD",
    "pirate-hunt": "\u6D77\u76D7\u9996\u6740",
    "pirate-sweep": "\u6D77\u76D7\u65E5\u5E38\u626B\u8361 \u514D\u8D39\u626B\u8361",
    "rewards": "\u8865\u5145\u798F\u5229\u4E0E\u9886\u53D6\u989D\u5EA6 \u6708\u5361 \u8D5B\u5B63\u5361 \u5E7F\u544A\u5956\u52B1",
    "hero-recruit": "\u82F1\u96C4\u62DB\u52DF\u5238 \u5355\u62BD \u5341\u8FDE \u4E94\u5341\u8FDE \u62DB\u52DF\u5361",
    "antique-recruit": "\u85CF\u54C1\u5238\u641C\u96C6 \u5355\u62BD \u5341\u8FDE \u4E94\u5341\u8FDE \u6D88\u8017\u5DF2\u6709\u85CF\u54C1\u5238",
    "discount-shop": "\u6298\u6263\u5546\u5E97\u8D2D\u4E70\u89C4\u5219 \u6298\u6263\u5E97",
    "shop-rewards": "\u5546\u57CE \u95EF\u5173\u8FBE\u6807 \u901A\u5173\u793C\u5305"
  },
  diamondGroups: ["snap", "merchant-week", "limited-boss", "daily-challenges", "gold", "forge", "cityWar", "treasure"],
  adGroups: ["building", "factory", "museum", "daily-challenges", "river-series", "snowball", "military-week", "beauty-contest"]
};
var activityFamilies = new Set(ACTIVITY_CATEGORIES.filter((category) => category.id !== "daily-actions").map((category) => category.id));
var configMenu = {
  base: { title: "\u57FA\u5730", families: consoleMenu.base },
  world: { title: "\u4E16\u754C", families: consoleMenu.world },
  heroes: { title: "\u82F1\u96C4", groups: ["appoint-activity", "hero-extra", "heroes", "antique"] },
  daily: { title: "\u65E5\u5E38", families: consoleMenu.daily.filter((family) => !activityFamilies.has(family.id)) },
  activity: { title: "\u6D3B\u52A8", families: consoleMenu.daily.filter((family) => activityFamilies.has(family.id)) }
};

// src/log-categories.mjs
var shopLogCategories = shopCatalog.map(({ id, name }) => ({ id, key: "shop-" + id, label: name + "\u5546\u5E97" }));
var categoriesByModule = {
  building: { building: "\u5EFA\u7B51" },
  factory: { production: "\u5DE5\u5382\u4E0E\u519C\u7530" },
  gather: { gather: "\u91C7\u96C6\u4E0E\u6253\u635E" },
  forge: { forge: "\u88C5\u5907\u81EA\u52A8\u953B\u9020" },
  resident: { events: "\u5C45\u6C11\u8BA2\u5355\u3001\u8D38\u6613\u6E2F\u4E0E\u968F\u673A\u4E8B\u4EF6" },
  pet: { seaBeast: "\u6D77\u517D\u57F9\u80B2\u4E0E\u6218\u5907\u5BA4" },
  museum: { base: "\u535A\u7269\u9986\u4E0E\u4ED8\u8D39\u70B9\u91D1" },
  homeland: { homeland: "\u5BB6\u56ED" },
  "chip-mine": { mine: "\u7845\u77FF\u91C7\u96C6" },
  "resource-field-upgrade": { resourceFields: "\u8D44\u6E90\u5730" },
  treasure: { treasure: "\u4E07\u5428\u5DE8\u8F6E" },
  radar: { radar: "\u8054\u76DF\u60C5\u62A5" },
  "pirate-hunt": { pirate: "\u6D77\u76D7\u6D3E\u9063" },
  cityWar: { alliance: "\u8054\u76DF\u57CE\u6218" },
  worldBoss: { boss: "\u4E16\u754CBoss" },
  "fleet-dispatch": { fleet: "\u8230\u961F\u4E0E\u7EF4\u4FEE" },
  rewards: { daily: "\u6BCF\u65E5\u4EFB\u52A1\u4E0E\u798F\u5229", welfare: "\u8865\u5145\u798F\u5229\u4E0E\u6743\u76CA", ads: "\u5E7F\u544A\u5956\u52B1", comic: "\u6F2B\u5267\u5956\u52B1" },
  "daily-actions": { arena: "\u7ADE\u6280\u573A" },
  "hero-recruit": { recruit: "\u82F1\u96C4\u62DB\u52DF" },
  "antique-recruit": { antiqueRecruit: "\u85CF\u54C1\u62DB\u52DF", antiqueTickets: "\u85CF\u54C1\u5238\u62DB\u52DF" },
  "trial-auto": { trials: "\u8BD5\u70BC\u63A8\u5173\u4E0E\u626B\u8361" },
  "mainline-auto": { stages: "\u4E3B\u7EBF\u63A8\u5173" },
  "pirate-sweep": { pirateSweep: "\u6D77\u76D7\u626B\u8361" },
  "daily-other": { fishBook: "\u9493\u9C7C\u56FE\u9274" },
  "guild-mutual": { guildAid: "\u5E38\u9A7B\u8054\u76DF\u4E92\u52A9" },
  "guild-recruit": { guildRecruit: "\u8054\u76DF\u81EA\u52A9\u52DF\u5175" },
  "guild-fort": { guildFort: "\u8054\u76DF\u5DE5\u4E8B\u6350\u6599" },
  "guild-tech": { guildTech: "\u8054\u76DF\u79D1\u6280" },
  ...Object.fromEntries(shopLogCategories.map(({ id, key, label }) => [id + "-shop", { [key]: label }])),
  snap: { snap: "\u6C34\u4E16\u754C\u724C" },
  snowball: { snowball: "\u8D70\u6C5F\u8E0F\u6D6A" },
  ultra: { ultra: "\u6781\u9650\u8BD5\u70BC" },
  catcher: { catcher: "\u6D77\u5E95\u635E\u6708" },
  "blind-box": { blindBox: "\u53CC\u8282\u76F2\u76D2" },
  "river-series": { edict: "\u9146\u90FD\u6CD5\u65E8", fengdu: "\u9146\u90FD\u8BE1\u4E8B\u4E0E\u9A71\u90AA\u9664\u795F", compass: "\u9F99\u738B\u7F57\u76D8" },
  "beauty-contest": { beauty: "\u6D77\u4E0A\u98CE\u91C7\u5927\u8D5B" },
  "limited-boss": { invasion: "\u8FDC\u53E4\u90AA\u9F9F\u5165\u4FB5" },
  "daily-events": { ranking: "\u51B2\u699C\u6D3B\u52A8", newbie: "\u65B0\u624B\u4E03\u65E5\u767B\u5F55" },
  "skin-event": { skin: "\u76AE\u80A4\u6D3B\u52A8" },
  "return-event": { churn: "\u56DE\u5F52\uFF0F\u6210\u957F\u52A9\u529B" },
  "merchant-week": { merchant: "\u6D77\u5546\u738B" },
  "hero-raid-auto": { heroRaid: "\u8D85\u51E1\u82F1\u96C4" },
  "daily-weekly": { weekly: "\u5468\u8F6E\u6362\u5956\u52B1", weekPass: "\u52C7\u58EB\u6218\u4EE4", weekHero: "\u82F1\u96C4\u5347\u661F\u8FBE\u6807", lottery: "\u5E78\u8FD0\u8F6C\u76D8\u4E0E\u5468\u62BD\u5956", weekChip: "\u7845\u6676\u8865\u7ED9", weekSupply: "\u5468\u6D3B\u52A8\u8865\u7ED9" },
  "guild-ship": { guildShip: "\u8054\u76DF\u5546\u8239" },
  tournament: { tournament: "\u64C2\u53F0\u8D5B" },
  "season-chest": { seasonChest: "\u8D5B\u5B63\u5956\u52B1" },
  "week-merchant": { orders: "\u4E0D\u5DEE\u94B1\u5546\u4EBA" },
  "military-week": { military: "\u519B\u5907\u7ADE\u8D5B" },
  "league-battle": { league: "\u8DE8\u670D\u79EF\u5206\u8D5B" },
  expedition: { expedition: "\u8FDC\u5F81" },
  "tasks-rewards": { taskRewards: "\u4EFB\u52A1\u6210\u5C31" },
  "shop-rewards": { shopRewards: "\u5546\u57CE\u5956\u52B1" }
};
var logOnlyCategories = { "activity-limited": { activity: "\u5176\u4ED6\u9650\u65F6\u6D3B\u52A8" } };
var sectionsFor = (families) => Object.fromEntries(families.map(({ id, title, groups }) => [title, Object.assign({}, ...groups.map((group) => categoriesByModule[group]), logOnlyCategories[id])]));
var LOG_MENU = {
  \u57FA\u5730: sectionsFor(consoleMenu.base),
  \u4E16\u754C: sectionsFor(consoleMenu.world),
  \u82F1\u96C4: { \u82F1\u96C4: { appoint: "\u6D3B\u52A8\u59D4\u4EFB", heroSpecial: "\u82F1\u96C4\u4E13\u9879\u517B\u6210", heroes: "\u82F1\u96C4\u517B\u6210", antiques: "\u85CF\u54C1\u517B\u6210" } },
  \u65E5\u5E38\u4E0E\u6D3B\u52A8: sectionsFor(consoleMenu.daily),
  \u7CFB\u7EDF: { \u7CFB\u7EDF: { system: "\u7CFB\u7EDF\u4E0E\u8FDE\u63A5", idle: "\u6302\u673A", codes: "\u793C\u5305\u5151\u6362" } }
};
var sections = Object.assign({}, ...Object.values(LOG_MENU));
var LOG_CATEGORIES = Object.assign({}, ...Object.values(sections));
var LOG_SECTIONS = Object.fromEntries(Object.entries(sections).map(([name, categories]) => [name, Object.keys(categories)]));
var LOG_GROUPS = Object.fromEntries(Object.entries(LOG_MENU).map(([name, families]) => [name, Object.keys(families).flatMap((title) => LOG_SECTIONS[title])]));
var tasksByCategory = {
  idle: ["loop.world", "loop.tasks", "loop.dailies", "resources.allowDiamonds"],
  base: ["museum", "freeGold", "paidGold", "gold", "adSpeedUpMuseum"],
  resourceFields: ["resources.autoUpgradeFields", "resources.fieldUpgradeLoop"],
  building: ["build", "finishUpgrade", "buildSupply", "upgrade", "speedUp", "building.finish", "building.collect", "adSpeedUpBuilding"],
  production: ["collect", "startProduce", "nativeProduce", "factory", "farm", "factory.cooperateNative", "adSpeedUpProduce"],
  gather: ["autoFish", "fishEnhance", "autoDive", "diveEnhance", "autoSalvage", "salvageEnhance", "floaters", "antiqueFloaters", "gather.upgradeFishing", "gather.keyOpen"],
  orders: ["weekMerchant", "weekFactory"],
  events: ["finishOrder", "denyOrder", "orderDaily", "cargo", "resident", "resident.reroll", "events"],
  pirate: ["pirateRoutine", "pirateHunt", "pirateHunt.autoAdvance"],
  pirateSweep: ["pirate", "pirateSweep"],
  mine: ["chipMine"],
  invasion: ["limitedBoss"],
  boss: ["worldBoss", "worldBossRewards"],
  radar: ["radar", "\u8054\u76DF\u60C5\u62A5"],
  treasure: ["treasure", "\u4E07\u5428\u5DE8\u8F6E"],
  alliance: ["cityWar", "\u57CE\u6218\u63A5\u7EED", "guildWelfare", "guildTitleReward", "worldOnlineRewards"],
  guildAid: ["guildMutual"],
  guildShip: ["guildShip"],
  guildRecruit: ["guildRecruit"],
  guildFort: ["guildFort"],
  guildTech: ["guildTech"],
  fleet: ["\u8230\u961F\u6218\u540E\u7EF4\u4FEE"],
  forge: ["forge", "\u88C5\u5907\u953B\u9020"],
  heroes: ["heroShowRewards"],
  heroSpecial: ["heroExtra"],
  recruit: ["freeRecruit", "ticketRecruit", "heroRecruitRewards", "heroAdRecruit", "heroTickets"],
  antiqueRecruit: ["antiqueAdRecruit", "freeAntiqueRecruit", "antiqueRecruitRewards"],
  seaBeast: ["pet", "petRoom"],
  antiques: ["antique"],
  antiqueTickets: ["antiqueTickets"],
  appoint: ["appoint"],
  homeland: ["homeland"],
  arena: ["arena", "arenaTopBonus"],
  league: ["leagueBattle", "leagueCollect", "leaguePassRewards"],
  trials: ["trialAuto", "trialSweep", "trialPaidSweep", "trialAdSweep"],
  expedition: ["expedition"],
  heroRaid: ["heroRaidAuto"],
  ultra: ["ultra"],
  stages: ["mainlineAuto"],
  welfare: ["welfareExtras", "limitedFreeGifts", "vipDailyGift"],
  skin: ["welfareSkin", "welfareExtras.skinActivity"],
  churn: ["welfareChurn", "welfareExtras.churnTasks"],
  weekChip: ["welfareChip"],
  ads: ["afkAd"],
  weekPass: ["weekPass"],
  lottery: ["weekTimes", "weekGift"],
  weekHero: ["weekHeroStar"],
  weekSupply: ["weekSupplyFree"],
  military: ["armsRaceRewards", "military.enabled"],
  edict: ["edict", "edictPass"],
  fengdu: ["evilExpel", "festivalSign", "festivalFreeGift", "festivalActiveRewards"],
  compass: ["compassDaily", "compassSpin", "compassReward", "compassAdGift"],
  beauty: ["beautyVotes", "beautyGift"],
  newbie: ["newbieLogin"],
  comic: ["comicDrama"],
  tournament: ["tournamentDailyGift"],
  seasonChest: ["seasonChest"],
  fishBook: ["fishBook"],
  ranking: ["pirateRankRewards", "warRankRewards"],
  snowball: ["snowball", "snowballPlay", "riverScore", "riverPass", "riverHelp"],
  snap: ["snap"],
  catcher: ["catcher"],
  blindBox: ["blindBox"],
  merchant: ["merchant", "merchantTrade", "merchantRewards"],
  taskRewards: ["tasks", "main", "branch", "achievement"],
  daily: ["dailyRewards", "chests", "gift", "mail", "afk", "afkUpgrade", "battleReportRewards"],
  ...Object.fromEntries(shopLogCategories.map(({ id, key }) => [key, ["shopSweep." + id]]))
};
var taskCategory = new Map(Object.entries(tasksByCategory).flatMap(([category, keys]) => keys.map((key) => [key, category])));
taskCategory.set("shop", "shop-discount");
taskCategory.set("discountShop", "shop-discount");
taskCategory.set("adShop", "shop-ad");
var activityRules = [
  ["edict", /酆都法旨|法旨战令|Edict/],
  ["fengdu", /酆都诡事|驱邪除祟|EvilExpel/],
  ["compass", /龙王罗盘|Compass/],
  ["beauty", /风采大赛|海上风采|Beauty/],
  ["military", /军备竞赛|ArmsRace/],
  ["weekPass", /勇士战令|周战令|WeekPass/],
  ["lottery", /幸运转盘|周抽奖|WeekLottery/],
  ["weekHero", /升星达标/],
  ["weekSupply", /周活动补给/],
  ["newbie", /新手七日|Newbie/],
  ["weekChip", /硅晶补给|硅晶达标|WeekChip/],
  ["skin", /皮肤活动|SkinActive/],
  ["churn", /成长助力|回归(?:活动|礼包)|Churn/],
  ["comic", /漫剧|ComicDrama/],
  ["tournament", /擂台赛|Tournament/],
  ["seasonChest", /赛季奖励|赛季目标|赛季宝箱|赛季钥匙|赛季兑换|SeasonChest|GotSeasonTask|SeasonFactoryCompose/],
  ["shopRewards", /闯关达标|通关礼包|PassStage/],
  ["fishBook", /钓鱼图鉴/]
];
var rules = [
  ["homeland", /家园|\b(?:Homeland|DualCombine)\w*|工坊(?:体力|棋盘|棋子|订单|免费宝箱|奖励区)/],
  ["shop-discount", /折扣(?:商店|店)|DiscountShop/i],
  ["shop-ad", /广告商店|AdShop/i],
  ...shopLogCategories.filter(({ id }) => id !== "discount" && id !== "ad").map(({ key, label }) => [key, new RegExp(label, "i")]),
  ...activityRules,
  ["idle", /^\s*(?:挂机第\s*\d+\s*轮结束|自动挂机(?:开始|结束|中止))/],
  ["codes", /礼包码|礼包兑换|GiftCode|\/api\/gift-codes/],
  ["resourceFields", /资源田|ChallengeResField|GiveUpResField|\/api\/world\/fields\//],
  ["heroRaid", /限时英雄(?:副本|活动)|超凡英雄|HeroRaid|\/api\/hero-raid/],
  ["ultra", /极限试炼|Ultra(?:Open|Info|Fight|Score)/],
  ["arena", /竞技场|Arena(?:Info|Challenge)/],
  ["league", /积分赛|League(?:Info|Battle|Got|Challenge|Collect)/],
  ["snowball", /走江踏浪|走江战令|走江助力|SnowBall|\/api\/snowball/i],
  ["snap", /水世界牌|Snap|\/api\/snap/],
  ["catcher", /海底捞月|捞月|Catcher/],
  ["blindBox", /盲盒|BlindBox/],
  ["welfare", /补充福利|成长助力|回归礼包|通关礼包|赛季卡|月卡|每日VIP|VIP每日|限购免费|赛季宝箱|Churn|PassStage/],
  ["recruit", /英雄(?:免费|免广告|广告|累计|券)?招募|用招募券补足|日常招募/],
  ["antiqueRecruit", /藏品(?:免费|免广告|广告|累计)?招募/],
  ["ads", /无权益广告|广告收益|广告加速|广告礼包|UseAd/],
  ["merchant", /海商王|走商|商会币|商船从港口|Trade(?:Move|Buy|Sell|Info|City)/],
  ["orders", /周订单|不差钱商人|WeekOrder/],
  ["guildAid", /联盟互助|联盟求助|求助物资|单次互助|GuildAid|\/api\/guild\/(?:mutual|aid)/],
  ["guildShip", /联盟商船|自动坐船|占舱|GuildShip|\/api\/guild\/ship/],
  ["guildRecruit", /募兵|GuildRecruit|GuildOrder/],
  ["guildFort", /工事捐料|联盟工事|GuildFort/],
  ["guildTech", /联盟科技|GuildTech|\/api\/guild\/tech/],
  ["appoint", /活动委任|委任预设|恢复委任|AppointmentActivity/],
  ["heroSpecial", /英雄专项养成/],
  ["antiqueTickets", /藏品券招募|藏品券搜集/],
  ["taskRewards", /任务成就|任务与成就|DrawMainTaskReward|GotBranchTaskReward|GotAchievementReward|(?:^|·\s*)(?:主线|支线|成就)\s+\d+(?=\s|$)/],
  ["radar", /联盟情报|雷达|Radar/],
  ["ranking", /冲榜|剿匪榜|杀敌榜|OpenRank/],
  ["pirateSweep", /海盗(?:日常|免费)?扫荡|扫荡海盗|PirateSweep/],
  ["pirate", /海盗|挂机首杀|Pirate/],
  ["mine", /硅矿|矿战|ChipMine/],
  ["invasion", /机械蛞蝓|远古邪龟|限时入侵首领|活动入侵|LimitedBoss/],
  ["boss", /世界[Bb]oss|WorldBoss/],
  ["forge", /锻造|MakeEquip/],
  ["fleet", /战后维修|普通维修|舰队调度|远征舰队编队/],
  ["expedition", /远征(?!舰队)|Expedition/],
  ["gather", /钓鱼|潜水|拾荒|打捞|漂浮物/],
  ["treasure", /万吨|巨轮|TreasureLoot/],
  ["alliance", /城战|联盟|Guild|WorldOnline|MoveFleetsToCity/],
  ["trials", /试炼|TrialRaid/],
  ["stages", /主线推关|ChallengeStage|主线.*(?:胜利|战败)/],
  ["weekly", /勇士战令|军备竞赛|周抽奖|周活动补给|周战令|幸运转盘|硅晶|升星达标|WeekPass|WeekLottery/],
  ["building", /收取建筑产物|CollectBuildingProduct/],
  ["production", /CollectFactory|GainFactory/],
  ["seaBeast", /海兽|宠物|PetBreed|PetLevel|PetAdvance/],
  ["antiques", /藏品|Antique/],
  ["heroes", /英雄|Hero|装备穿戴|强化石/],
  ["base", /博物馆|点金|Museum/],
  ["production", /工厂|排产|播种|农田|采集|收取.*成品|MakeEquip/],
  ["events", /居民|贸易港|随机事件|事件.*选择|Refugee/],
  ["building", /建筑|建造|竣工|蓝图|升级.*厂/],
  ["activity", /罗盘|海上风采|酆都|驱邪|法旨|新手七日|漫剧|擂台赛|活动|Linkage/],
  ["daily", /领奖|领取|邮件|任务|宝箱|免费|赠礼|Reward/],
  ["idle", /挂机|自动项目/]
];

// src/ui/layout.tsx
var tabs = [
  ["overview", "\u603B\u89C8", LayoutDashboard],
  ["idle", "\u6302\u673A", Timer],
  ["settings", "\u914D\u7F6E", Settings2],
  ["resources", "\u624B\u52A8", Gift],
  ["account", "\u8D26\u53F7", ContactRound],
  ["general", "\u901A\u7528", SlidersHorizontal]
];
function chrome(mastIconUrl) {
  return renderToStaticMarkup(/* @__PURE__ */ React9.createElement("header", null, /* @__PURE__ */ React9.createElement("div", { className: "headline" }, /* @__PURE__ */ React9.createElement("div", { className: "mast-icon", role: "img", "aria-label": "\u75AF\u72C2\u6C34\u4E16\u754C" }, /* @__PURE__ */ React9.createElement("img", { src: mastIconUrl, width: 32, height: 32, alt: "" })), /* @__PURE__ */ React9.createElement("div", { className: "connection" }, /* @__PURE__ */ React9.createElement("label", { className: "account-label", htmlFor: "account" }, "\u5F53\u524D\u8D26\u53F7"), /* @__PURE__ */ React9.createElement("select", { id: "account", className: "config-select", title: "\u9009\u62E9\u8D26\u53F7" })), /* @__PURE__ */ React9.createElement("div", { className: "header-actions" }, /* @__PURE__ */ React9.createElement(Button, { id: "account-pause", size: "sm", variant: "outline", disabled: true }, "\u5F00\u59CB\u6302\u673A"), /* @__PURE__ */ React9.createElement(Button, { id: "logs-open", size: "sm", variant: "outline", "aria-haspopup": "dialog", "aria-controls": "journal-dialog" }, "\u65E5\u5FD7 ", /* @__PURE__ */ React9.createElement("span", { id: "log-top-count" }, "0")), /* @__PURE__ */ React9.createElement(Button, { id: "console-search-open", type: "button", size: "icon-sm", variant: "outline", "aria-label": "\u7AD9\u5185\u641C\u7D22", "aria-haspopup": "dialog", "aria-controls": "console-search", title: "\u7AD9\u5185\u641C\u7D22\uFF08Ctrl+K\uFF09" }, /* @__PURE__ */ React9.createElement(Search, { className: "size-3.5", "aria-hidden": "true" })))), /* @__PURE__ */ React9.createElement("nav", { id: "tabs", "aria-label": "\u529F\u80FD\u5BFC\u822A" }, tabs.map(
    ([key, title, Icon]) => /* @__PURE__ */ React9.createElement(Button, { key, "data-tab": key, "aria-current": key === "overview" ? "page" : void 0, variant: "ghost", className: "h-8 gap-1 px-2" }, /* @__PURE__ */ React9.createElement(Icon, { "aria-hidden": "true" }), title)
  ))));
}
function journal() {
  return renderToStaticMarkup(/* @__PURE__ */ React9.createElement("dialog", { id: "journal-dialog", "aria-label": "\u8FD0\u884C\u65E5\u5FD7" }, /* @__PURE__ */ React9.createElement("aside", { id: "journal", "aria-label": "\u8FD0\u884C\u65E5\u5FD7" }, /* @__PURE__ */ React9.createElement(Card, null, /* @__PURE__ */ React9.createElement(CardHeader, null, /* @__PURE__ */ React9.createElement("div", { className: "journal-top" }, /* @__PURE__ */ React9.createElement(CardTitle, null, "\u8FD0\u884C\u65E5\u5FD7"), /* @__PURE__ */ React9.createElement(Badge, { id: "log-count" }, "0"), /* @__PURE__ */ React9.createElement(Button, { id: "logs-close", size: "sm", variant: "outline", "aria-label": "\u5173\u95ED\u8FD0\u884C\u65E5\u5FD7" }, "\u5173\u95ED"))), /* @__PURE__ */ React9.createElement(CardContent, null, /* @__PURE__ */ React9.createElement("div", { className: "log-tag-row" }, /* @__PURE__ */ React9.createElement("div", { className: "log-tags", id: "log-account-filters", role: "group", "aria-label": "\u65E5\u5FD7\u8D26\u53F7\u7B5B\u9009" })), /* @__PURE__ */ React9.createElement("div", { className: "log-toolbar" }, /* @__PURE__ */ React9.createElement("select", { id: "log-category", "aria-label": "\u65E5\u5FD7\u529F\u80FD\u5206\u7C7B", defaultValue: "all" }, /* @__PURE__ */ React9.createElement("option", { value: "all" }, "\u5168\u90E8\u529F\u80FD"), Object.entries(LOG_MENU).map(([group, sections2]) => /* @__PURE__ */ React9.createElement(React9.Fragment, { key: group }, /* @__PURE__ */ React9.createElement("option", { value: "group:" + group }, group), Object.entries(sections2).map(([section, categories]) => {
    const entries = Object.entries(categories);
    const hasSubgroup = section !== group;
    const indent = hasSubgroup ? "\u3000\u3000" : "\u3000";
    if (hasSubgroup && entries.length === 1) {
      return /* @__PURE__ */ React9.createElement("option", { key: section, value: entries[0][0], "data-log-indent": "\u3000" }, "\u3000" + section);
    }
    return /* @__PURE__ */ React9.createElement(React9.Fragment, { key: section }, hasSubgroup && /* @__PURE__ */ React9.createElement("option", { value: "section:" + section }, "\u3000" + section), entries.map(([key, label]) => /* @__PURE__ */ React9.createElement("option", { key, value: key, "data-log-indent": indent }, indent + label)));
  })))), /* @__PURE__ */ React9.createElement("div", { className: "log-filter", role: "group", "aria-label": "\u65E5\u5FD7\u7B5B\u9009" }, /* @__PURE__ */ React9.createElement(Button, { id: "log-all", size: "sm", variant: "outline", "aria-pressed": "true" }, "\u5168\u90E8"), /* @__PURE__ */ React9.createElement(Button, { id: "log-issues", size: "sm", variant: "outline", "aria-pressed": "false" }, "\u5F02\u5E38")), /* @__PURE__ */ React9.createElement(Button, { id: "log-clear", size: "sm", variant: "outline", disabled: true }, "\u6E05\u7A7A\u65E5\u5FD7")), /* @__PURE__ */ React9.createElement("div", { id: "log", role: "log", "aria-live": "polite", "aria-label": "\u64CD\u4F5C\u8BB0\u5F55" }), /* @__PURE__ */ React9.createElement("p", { id: "log-empty", role: "status" }, "\u8FD8\u6CA1\u6709\u8FD0\u884C\u8BB0\u5F55"), /* @__PURE__ */ React9.createElement("div", { id: "log-pages", className: "bar", role: "group", "aria-label": "\u65E5\u5FD7\u5206\u9875", hidden: true }, /* @__PURE__ */ React9.createElement(Button, { id: "log-latest", size: "sm", variant: "outline", hidden: true }, "\u8FD4\u56DE\u6700\u65B0"), /* @__PURE__ */ React9.createElement(Button, { id: "log-older", size: "sm", variant: "outline", hidden: true }, "\u52A0\u8F7D\u66F4\u65E9"), /* @__PURE__ */ React9.createElement(Button, { id: "log-retry", size: "sm", variant: "outline", hidden: true }, "\u91CD\u8BD5")))))));
}
function dialogs() {
  return renderToStaticMarkup(/* @__PURE__ */ React9.createElement(React9.Fragment, null, /* @__PURE__ */ React9.createElement("dialog", { id: "console-search", "aria-labelledby": "console-search-title" }, /* @__PURE__ */ React9.createElement(Card, null, /* @__PURE__ */ React9.createElement(CardHeader, null, /* @__PURE__ */ React9.createElement("div", { className: "console-search-heading" }, /* @__PURE__ */ React9.createElement(CardTitle, { id: "console-search-title" }, "\u7AD9\u5185\u641C\u7D22"), /* @__PURE__ */ React9.createElement(Button, { id: "console-search-close", type: "button", size: "sm", variant: "outline" }, "\u5173\u95ED"))), /* @__PURE__ */ React9.createElement(CardContent, null, /* @__PURE__ */ React9.createElement(Input, { id: "console-search-query", type: "search", placeholder: "\u641C\u7D22\u529F\u80FD\u6216\u914D\u7F6E\u9879", "aria-label": "\u641C\u7D22\u529F\u80FD\u6216\u914D\u7F6E\u9879", "aria-controls": "console-search-results" }), /* @__PURE__ */ React9.createElement("div", { id: "console-search-results", "aria-live": "polite" })))), /* @__PURE__ */ React9.createElement("dialog", { id: "gear-detail-dialog", "aria-labelledby": "gear-detail-title" }, /* @__PURE__ */ React9.createElement("div", { id: "gear-detail-content" })), /* @__PURE__ */ React9.createElement("dialog", { id: "modal", "aria-labelledby": "m-title" }, /* @__PURE__ */ React9.createElement(Card, null, /* @__PURE__ */ React9.createElement(CardHeader, null, /* @__PURE__ */ React9.createElement(CardTitle, { id: "m-title" })), /* @__PURE__ */ React9.createElement(CardContent, null, /* @__PURE__ */ React9.createElement("div", { id: "m-body" }), /* @__PURE__ */ React9.createElement("div", { className: "bar dialog-actions" }, /* @__PURE__ */ React9.createElement(Button, { id: "m-ok" }, "\u786E\u8BA4"), /* @__PURE__ */ React9.createElement(Button, { id: "m-factory-auto", type: "button", variant: "outline", hidden: true }, "\u81EA\u52A8\u751F\u4EA7"), /* @__PURE__ */ React9.createElement("div", { id: "m-extra-actions", hidden: true }), /* @__PURE__ */ React9.createElement(Button, { id: "m-cancel", variant: "outline" }, "\u53D6\u6D88"))))), /* @__PURE__ */ React9.createElement("dialog", { id: "account-dialog", "aria-labelledby": "account-title" }, /* @__PURE__ */ React9.createElement("form", { method: "dialog" }, /* @__PURE__ */ React9.createElement(Card, null, /* @__PURE__ */ React9.createElement(CardHeader, null, /* @__PURE__ */ React9.createElement(CardTitle, { id: "account-title" })), /* @__PURE__ */ React9.createElement(CardContent, null, /* @__PURE__ */ React9.createElement("p", { id: "account-message" }), /* @__PURE__ */ React9.createElement(Input, { id: "account-label-input", "aria-label": "\u8D26\u53F7\u5907\u6CE8" }), /* @__PURE__ */ React9.createElement("div", { className: "bar dialog-actions" }, /* @__PURE__ */ React9.createElement(Button, { value: "ok" }, "\u786E\u8BA4"), /* @__PURE__ */ React9.createElement(Button, { value: "cancel", variant: "outline" }, "\u53D6\u6D88")))))), /* @__PURE__ */ React9.createElement("div", { id: "ui-help-popover", className: "help-popover", role: "dialog", "aria-modal": "false", "aria-labelledby": "ui-help-title", tabIndex: -1, hidden: true }, /* @__PURE__ */ React9.createElement("div", { className: "help-popover-head" }, /* @__PURE__ */ React9.createElement("strong", { id: "ui-help-title" }, "\u8BF4\u660E"), /* @__PURE__ */ React9.createElement("button", { type: "button", id: "ui-help-close", "aria-label": "\u5173\u95ED\u8BF4\u660E" }, "\u5173\u95ED")), /* @__PURE__ */ React9.createElement("div", { id: "ui-help-body" }))));
}
function templates() {
  return renderToStaticMarkup(/* @__PURE__ */ React9.createElement(React9.Fragment, null, /* @__PURE__ */ React9.createElement("template", { id: "ui-table" }, /* @__PURE__ */ React9.createElement(Table, null, /* @__PURE__ */ React9.createElement(TableHeader, null, /* @__PURE__ */ React9.createElement(TableRow, null, /* @__PURE__ */ React9.createElement(TableHead, null))), /* @__PURE__ */ React9.createElement(TableBody, null, /* @__PURE__ */ React9.createElement(TableRow, null, /* @__PURE__ */ React9.createElement(TableCell, null))))), /* @__PURE__ */ React9.createElement("template", { id: "ui-button" }, /* @__PURE__ */ React9.createElement(Button, { variant: "outline", size: "sm" })), /* @__PURE__ */ React9.createElement("template", { id: "ui-primary-button" }, /* @__PURE__ */ React9.createElement(Button, { size: "sm" })), /* @__PURE__ */ React9.createElement("template", { id: "ui-speed-up-icon" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "outline", size: "icon-sm", title: "\u52A0\u901F", "aria-haspopup": "dialog" }, /* @__PURE__ */ React9.createElement(Zap, { className: "size-3.5", "aria-hidden": "true" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-factory-start" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "outline", size: "icon-xs", title: "\u624B\u52A8\u6392\u4EA7", "aria-haspopup": "dialog" }, /* @__PURE__ */ React9.createElement(ListPlus, { className: "size-3.5", "aria-hidden": "true" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-factory-settings" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "outline", size: "icon-xs", title: "\u6E38\u620F\u5185\u81EA\u52A8\u751F\u4EA7\u8BBE\u7F6E", "aria-haspopup": "dialog" }, /* @__PURE__ */ React9.createElement(Settings, { className: "size-3.5", "aria-hidden": "true" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-select" }, /* @__PURE__ */ React9.createElement(NativeSelect, { size: "sm" })), /* @__PURE__ */ React9.createElement("template", { id: "ui-delete" }, /* @__PURE__ */ React9.createElement(Button, { variant: "destructive", size: "sm" })), /* @__PURE__ */ React9.createElement("template", { id: "ui-switch" }, /* @__PURE__ */ React9.createElement(Switch, { type: "button", className: "p-0" })), /* @__PURE__ */ React9.createElement("template", { id: "ui-account-switch" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "outline", size: "icon-sm", title: "\u5207\u6362\u5230\u5B83" }, /* @__PURE__ */ React9.createElement(ArrowLeftRight, { "aria-hidden": "true", className: "size-3.5" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-account-management" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "outline", size: "icon-sm" }, /* @__PURE__ */ React9.createElement(Play, { "aria-hidden": "true", className: "size-3.5", "data-management-icon": "play" }), /* @__PURE__ */ React9.createElement(Pause, { "aria-hidden": "true", className: "size-3.5", "data-management-icon": "pause" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-account-login-settings" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "outline", size: "icon-sm", title: "\u767B\u5F55\u8BBE\u7F6E", "aria-haspopup": "dialog" }, /* @__PURE__ */ React9.createElement(Settings2, { "aria-hidden": "true", className: "size-3.5" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-account-copy" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "outline", size: "icon-sm", title: "\u590D\u5236\u914D\u7F6E", "aria-haspopup": "dialog" }, /* @__PURE__ */ React9.createElement(Copy, { "aria-hidden": "true", className: "size-3.5" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-account-rename" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "outline", size: "icon-sm", title: "\u6539\u5907\u6CE8", "aria-haspopup": "dialog" }, /* @__PURE__ */ React9.createElement(Pencil, { "aria-hidden": "true", className: "size-3.5" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-account-delete" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "destructive", size: "icon-sm", title: "\u5220\u9664", "aria-haspopup": "dialog" }, /* @__PURE__ */ React9.createElement(Trash2, { "aria-hidden": "true", className: "size-3.5" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-fleet-view" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "outline", size: "icon-sm", "aria-haspopup": "dialog" }, /* @__PURE__ */ React9.createElement(Eye, { "aria-hidden": "true", className: "size-3.5" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-fleet-edit" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "outline", size: "icon-sm", "aria-haspopup": "dialog" }, /* @__PURE__ */ React9.createElement(Pencil, { "aria-hidden": "true", className: "size-3.5" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-fleet-save" }, /* @__PURE__ */ React9.createElement(Button, { type: "button", variant: "outline", size: "icon-sm" }, /* @__PURE__ */ React9.createElement(Save, { "aria-hidden": "true", className: "size-3.5" }))), /* @__PURE__ */ React9.createElement("template", { id: "ui-badge" }, /* @__PURE__ */ React9.createElement(Badge, { variant: "outline" }))));
}

// src/ui/pages.tsx
import * as React10 from "react";
import { renderToStaticMarkup as renderToStaticMarkup2 } from "react-dom/server";
import { ChevronRight } from "lucide-react";
import { MessageCircle, Music2, QrCode, RefreshCw, Smartphone } from "lucide-react";

// src/system-auth-store.mjs
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

// src/json-store.mjs
var waitBuffer = new Int32Array(new SharedArrayBuffer(4));

// src/account-resource-limits.mjs
var defaultResourceLimits = Object.freeze({ automationConcurrency: 1, manualConcurrency: 2, accountsPerUser: 2 });
var MAX_MANUAL_CONCURRENCY = 10;

// src/system-auth-store.mjs
var derive = promisify(scrypt);
var cost = { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 };
var REMEMBER_LOGIN_DAYS = 30;
var ADMIN_SETUP_MINUTES = 10;

// src/ui/feedback.mjs
var feedbackCss = `
.console-feedback { position:fixed; inset:auto 16px max(12px, env(safe-area-inset-bottom)) auto; z-index:1100;
  display:grid; gap:6px; width:min(400px, calc(100% - 32px)); margin:0; padding:0;
  border:0; background:transparent; color:var(--ink,#18343c); pointer-events:none; }
.console-feedback[hidden], .console-feedback[popover]:not(:popover-open) { display:none; }
.console-feedback-card { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px 8px; align-items:start;
  padding:8px 9px 8px 11px; border:1px solid var(--line,#bfd1cf); border-inline-start:3px solid var(--teal,#136779);
  border-radius:6px; background:#fff; box-shadow:0 4px 16px #102d3926; pointer-events:auto; }
.console-feedback-card[data-kind=success] { border-inline-start-color:#26705b; }
.console-feedback-card[data-kind=error] { border-inline-start-color:#a1362c; }
.console-feedback-card[data-kind=warning] { border-inline-start-color:#90601f; }
.console-feedback-text { padding-block:3px; font-size:13px; line-height:1.5; max-height:22dvh;
  overflow:auto; overflow-wrap:anywhere; }
.console-feedback-card button { font:inherit; border:1px solid var(--line,#bfd1cf); border-radius:4px; background:#fff; color:inherit; }
.console-feedback-close { min-width:26px; min-height:26px; cursor:pointer; }
.console-feedback-action { grid-column:1; justify-self:start; cursor:pointer; }
@media(max-width:600px) { .console-feedback { inset-inline:12px; width:auto; } }
`;
var feedbackScript = `
const feedbackNotices = new Map();
let feedbackLayer;

function dismissFeedback(key) {
  const notice = feedbackNotices.get(key);
  if (!notice) return;
  clearTimeout(notice.timer);
  notice.card.remove();
  feedbackNotices.delete(key);
  if (!feedbackNotices.size) {
    if (feedbackLayer.hidePopover && feedbackLayer.matches(':popover-open')) feedbackLayer.hidePopover();
    feedbackLayer.hidden = true;
  }
}

function feedbackKind(key) {
  return feedbackNotices.get(key)?.kind;
}

document.addEventListener('close', event => {
  if (event.target === feedbackLayer?.parentElement && !event.target.open) {
    for (const key of feedbackNotices.keys()) dismissFeedback(key);
  }
}, true);

function showFeedback(key, text, kind = 'info', action) {
  if (!text) { dismissFeedback(key); return; }
  const previous = feedbackNotices.get(key);
  if (previous?.text === text && previous.kind === kind) return;
  dismissFeedback(key);
  if (feedbackNotices.size >= 3) dismissFeedback(feedbackNotices.keys().next().value);
  const owner = document.activeElement?.closest('dialog[open]') ||
    [...document.querySelectorAll('dialog:modal')].at(-1) || document.body;
  if (!feedbackLayer?.isConnected) {
    feedbackLayer = document.createElement('div');
    feedbackLayer.className = 'console-feedback';
    if (feedbackLayer.showPopover) feedbackLayer.setAttribute('popover', 'manual');
  }
  if (feedbackLayer.parentElement !== owner) owner.append(feedbackLayer);
  feedbackLayer.hidden = false;
  if (feedbackLayer.showPopover && !feedbackLayer.matches(':popover-open')) feedbackLayer.showPopover();

  const card = document.createElement('div');
  card.className = 'console-feedback-card';
  card.dataset.kind = kind;
  const message = document.createElement('div');
  message.className = 'console-feedback-text';
  message.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const close = document.createElement('button');
  close.className = 'console-feedback-close';
  close.type = 'button';
  close.setAttribute('aria-label', '\u5173\u95ED\u63D0\u793A');
  close.textContent = '\xD7';
  close.onclick = () => dismissFeedback(key);
  card.append(message, close);
  if (action) {
    const button = document.createElement('button');
    button.className = 'console-feedback-action';
    button.type = 'button';
    button.textContent = action.label;
    button.onclick = action.run;
    card.append(button);
  }
  const notice = { text, kind, card, timer:null };
  const schedule = () => {
    clearTimeout(notice.timer);
    if (feedbackNotices.get(key) === notice && !card.matches(':hover') && !card.contains(document.activeElement)) {
      notice.timer = setTimeout(() => dismissFeedback(key), action ? 12000 : kind === 'error' ? 8000 : 5000);
    }
  };
  card.onpointerenter = card.onfocusin = () => clearTimeout(notice.timer);
  card.onpointerleave = schedule;
  card.onfocusout = event => { if (!card.contains(event.relatedTarget)) queueMicrotask(schedule); };
  feedbackNotices.set(key, notice);
  feedbackLayer.append(card);
  message.textContent = text;
  schedule();
}
`;

// src/system-auth-pages.mjs
var style = `
:root {
  font:14px/1.6 "Microsoft YaHei UI","PingFang SC",system-ui,sans-serif;
  color:#18343c;
  background:#edf4f2;
  color-scheme:light;
  --accent:#126476;
  --muted:#4c686e;
  --line:#cbdcda;
}
* { box-sizing:border-box }
body { margin:0; min-height:100vh; min-height:100svh; display:grid; grid-template-rows:auto 1fr }
a { color:var(--accent); text-underline-offset:3px }
[hidden] { display:none!important }
header { background:#fff; border-bottom:1px solid var(--line) }
.login-topbar {
  width:min(100%,1120px); min-height:64px; margin:auto; padding-inline:20px;
  display:flex; align-items:center; justify-content:space-between; gap:12px;
}
.login-brand { display:flex; align-items:center; gap:9px; font-size:15px }
.login-brand-mark { position:relative; display:grid; place-items:center; width:34px; height:34px; flex:none; border-radius:8px; background:#124b58 }
.login-brand-mark::before { content:""; width:17px; height:17px; border:1.5px solid #faecd0; border-radius:50% }
.login-brand-mark::after { content:""; position:absolute; width:5px; height:11px; background:#faecd0; clip-path:polygon(100% 0,76% 73%,0 100%,20% 28%); transform:rotate(28deg) }
.login-return { display:inline-flex; align-items:center; min-height:44px; white-space:nowrap; font-size:13px }
.login { display:grid; place-items:center; padding:28px 16px }
.login-card {
  width:min(100%,432px); padding:32px; background:#fff; border:1px solid var(--line); border-radius:14px;
  box-shadow:0 14px 38px #17384112;
}
.login-heading { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:5px 12px }
.login-heading h1 { margin:0; font-size:26px; line-height:1.22; letter-spacing:-.02em }
.login-mode { color:#1d655b; font-size:12px; background:#eaf4f0; border-radius:5px; padding:2px 7px }
.login-mode[data-enabled="false"] { background:#eef3f4; color:var(--muted) }
.login-intro { margin:8px 0 22px; color:var(--muted); font-size:13px }
#login { display:grid; gap:14px }
.login-field label { display:block; margin-bottom:5px; font-weight:600 }
input,button { font:inherit }
.login-field input {
  display:block; width:100%; min-height:46px; padding:8px 11px; color:inherit; background:#fcfefd;
  border:1px solid #9ab5b6; border-radius:6px;
}
.login-field input:hover { border-color:#61898c }
.login-field input:focus { border-color:var(--accent); background:#fff }
:focus-visible { outline:2px solid #147888; outline-offset:3px }
.login-remember {
  display:flex; align-items:center; gap:9px; min-height:44px; margin:-3px 0; cursor:pointer;
}
.login-remember input { margin:0; width:17px; height:17px; flex:none; accent-color:var(--accent) }
.login-remember-copy { display:flex; flex-wrap:wrap; align-items:baseline; gap:1px 8px }
.login-remember small { font-size:12px; color:var(--muted) }
#login-submit {
  width:100%; min-height:46px; border:1px solid var(--accent); border-radius:6px; padding:8px 14px;
  background:var(--accent); color:#fff; font-weight:600; cursor:pointer;
}
#login-submit:hover:enabled { background:#0d5363 }
#login-submit:disabled { opacity:.58; cursor:wait }
#setup p { margin:0 0 8px }
#setup a { display:inline-flex; min-height:44px; align-items:center }
#setup .muted { color:var(--muted) }
@media(max-width:640px) {
  .login-topbar { min-height:56px; padding-inline:16px }
  .login { align-items:start; padding-block:24px }
  .login-card { padding:22px 20px; border-radius:12px }
  .login-heading h1 { font-size:24px }
  .login-field input { min-height:48px; font-size:16px }
  #login-submit { min-height:48px }
}
@media(max-width:360px) { .login-card { padding-inline:16px } }
`;
function shell(title, body, script) {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + " \xB7 \u75AF\u72C2\u6C34\u4E16\u754C</title><style>" + style + feedbackCss + "</style></head><body>" + body + "<script>" + feedbackScript + script + "</script></body></html>";
}
var common = (prefix = "") => `
const $=id=>document.getElementById(${JSON.stringify(prefix)}+id);let state=null;
function message(text,error=false){showFeedback('system-auth',text,error?'error':'success');}
function report(error){message(error.message,true);}
async function api(url,method='GET',body){
 const headers={};if(method!=='GET'){headers['content-type']='application/json';if(state?.csrf)headers['x-system-csrf']=state.csrf;}
 const res=await fetch(url,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'});
 const data=await res.json();if(!res.ok){if(res.status===401&&location.pathname==='/system'){document.body.replaceChildren();location.replace('/login?next=%2Fsystem');}throw Error(data.error||'\u8BF7\u6C42\u5931\u8D25');}return data;
}
function work(form,fn){
 form.addEventListener('submit',async event=>{event.preventDefault();const button=event.submitter; if(button)button.disabled=true;
 try{await fn();}catch(error){report(error);}finally{if(button)button.disabled=false;}});
}
`;
var loginPage = shell("\u7CFB\u7EDF\u767B\u5F55", `
<header><div class="login-topbar"><strong class="login-brand"><span class="login-brand-mark" aria-hidden="true"></span>\u75AF\u72C2\u6C34\u4E16\u754C</strong><a class="login-return" href="/">\u8FD4\u56DE\u63A7\u5236\u53F0</a></div></header>
<main class="login"><section class="login-card" aria-labelledby="login-title">
<div class="login-heading"><h1 id="login-title">\u7CFB\u7EDF\u767B\u5F55</h1><span id="mode" class="login-mode" hidden></span></div>
<p class="login-intro">\u4F7F\u7528\u7CFB\u7EDF\u7528\u6237\u767B\u5F55\uFF0C\u6E38\u620F\u8D26\u53F7\u72EC\u7ACB\u7BA1\u7406\u3002</p>
<form id="login" action="/api/auth/login" method="post">
  <div class="login-field"><label for="username">\u7528\u6237\u540D</label><input id="username" name="username" autocomplete="username" autocapitalize="none" enterkeyhint="next" required maxlength="40"></div>
  <div class="login-field"><label for="password">\u5BC6\u7801</label><input id="password" name="password" type="password" autocomplete="current-password" enterkeyhint="go" required maxlength="128"></div>
  <label class="login-remember" for="remember">
    <input id="remember" name="remember" type="checkbox" aria-labelledby="remember-label" aria-describedby="remember-hint">
    <span class="login-remember-copy"><span id="remember-label">\u8BB0\u4F4F\u5BC6\u7801</span><small id="remember-hint">\u5F53\u524D\u8BBE\u5907\u4FDD\u6301\u767B\u5F55 ${REMEMBER_LOGIN_DAYS} \u5929</small></span>
  </label>
  <button id="login-submit" type="submit" disabled>\u767B\u5F55</button>
</form>
<div id="setup" hidden><p>\u5C1A\u672A\u521B\u5EFA\u7CFB\u7EDF\u7BA1\u7406\u5458\u3002</p><a href="/#tab-general">\u4F7F\u7528\u4E00\u6B21\u6027\u8BBE\u7F6E\u7801\u521B\u5EFA\u7BA1\u7406\u5458</a></div>
</section></main>`, common() + `
const next=new URLSearchParams(location.search).get('next')==='/system'?'/#tab-general':'/';
const submit=$('login-submit');
api('/api/auth/status').then(s=>{
 state=s;
 if(s.authenticated){location.replace(next);return;}
 $('mode').textContent=s.enabled?'\u767B\u5F55\u4FDD\u62A4\u5DF2\u5F00\u542F':'\u4E1A\u52A1\u767B\u5F55\u4FDD\u62A4\u672A\u5F00\u542F';
 $('mode').dataset.enabled=String(s.enabled);$('mode').hidden=false;
 $('setup').hidden=s.initialized;$('login').hidden=!s.initialized;submit.disabled=!s.initialized;
}).catch(e=>message(e.message,true));
work($('login'),async()=>{
 message('');submit.textContent='\u767B\u5F55\u4E2D\u2026';
 try {
  await api('/api/auth/login','POST',{username:$('username').value,password:$('password').value,remember:$('remember').checked});
  try {
   const notices=new BroadcastChannel('cw-system-identity');notices.postMessage(null);notices.close();
  } catch { try { localStorage.setItem('cw-system-identity-changed',Date.now()+':'+Math.random()); } catch {} }
  $('password').value='';location.replace(next);
 } finally { submit.textContent='\u767B\u5F55'; }
});
`);
var managementBody = `
<p id="identity" class="muted">\u6B63\u5728\u8BFB\u53D6\u767B\u5F55\u4FE1\u606F\u2026</p>
<form id="setup-form" hidden><p>\u9996\u6B21\u4F7F\u7528\uFF0C\u5728\u8FD9\u91CC\u521B\u5EFA\u7CFB\u7EDF\u7BA1\u7406\u5458\u3002\u767B\u5F55\u4FDD\u62A4\u9ED8\u8BA4\u5173\u95ED\u3002</p><div class="fields">
<div><label for="setup-user">\u7BA1\u7406\u5458\u7528\u6237\u540D</label><input id="setup-user" autocomplete="username" required pattern="[a-zA-Z0-9_.\\-]{3,40}" maxlength="40"></div>
<div><label for="setup-code">\u4E00\u6B21\u6027\u8BBE\u7F6E\u7801</label><input id="setup-code" type="password" autocomplete="off" required minlength="43" maxlength="43"></div>
<div><label for="setup-password">\u7BA1\u7406\u5458\u5BC6\u7801</label><input id="setup-password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></div>
<div><label for="setup-confirm">\u786E\u8BA4\u7BA1\u7406\u5458\u5BC6\u7801</label><input id="setup-confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></div></div>
<p class="muted">\u5728\u90E8\u7F72\u673A\u7EC8\u7AEF\u6216 SSH \u4F1A\u8BDD\u4E2D\u8FD0\u884C\u4E0B\u65B9\u547D\u4EE4\u83B7\u53D6\u8BBE\u7F6E\u7801\uFF0C${ADMIN_SETUP_MINUTES} \u5206\u949F\u5185\u6709\u6548\u3002</p>
<p class="muted"><code id="setup-command" class="setup-command"></code></p>
<p class="muted">\u7528\u6237\u540D\u4E3A 3 \u81F3 40 \u4F4D\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u70B9\u3001\u4E0B\u5212\u7EBF\u6216\u77ED\u6A2A\u7EBF\u3002\u5BC6\u7801\u4E3A 12 \u81F3 128 \u4E2A\u5B57\u7B26\u3002</p><button type="submit">\u521B\u5EFA\u7BA1\u7406\u5458\u5E76\u767B\u5F55</button></form>
<form id="inline-login" hidden><p>\u4E1A\u52A1\u767B\u5F55\u4FDD\u62A4\u5173\u95ED\u65F6\uFF0C\u7BA1\u7406\u7CFB\u7EDF\u7528\u6237\u4ECD\u9700\u767B\u5F55\u3002</p><div class="fields"><div><label for="login-user">\u7CFB\u7EDF\u7528\u6237\u540D</label><input id="login-user" autocomplete="username" required maxlength="40"></div><div><label for="login-password">\u7CFB\u7EDF\u5BC6\u7801</label><input id="login-password" type="password" autocomplete="current-password" required maxlength="128"></div></div><div class="actions"><button type="submit">\u767B\u5F55\u7CFB\u7EDF\u7BA1\u7406</button></div></form>
<div class="actions"><button id="logout" class="secondary" hidden>\u9000\u51FA\u7CFB\u7EDF\u767B\u5F55</button><button id="show-password" type="button" class="secondary" hidden>\u4FEE\u6539\u6211\u7684\u5BC6\u7801</button></div>
<div id="admin" hidden>
<section><form id="settings"><label class="check"><input id="enabled" type="checkbox">\u5F00\u542F\u4E1A\u52A1\u767B\u5F55\u4FDD\u62A4</label><p class="muted">\u5F00\u542F\u540E\uFF0C\u6240\u6709\u4E1A\u52A1\u9875\u9762\u548C\u63A5\u53E3\u5FC5\u987B\u767B\u5F55\u3002\u5173\u95ED\u540E\u672A\u767B\u5F55\u8BBF\u95EE\u8005\u4EC5\u4F7F\u7528\u72EC\u7ACB\u8BBF\u5BA2\u8D26\u53F7\u533A\uFF0C\u7528\u6237\u7BA1\u7406\u4ECD\u9650\u7BA1\u7406\u5458\u3002\u5207\u6362\u7ACB\u5373\u751F\u6548\uFF0C\u4E0D\u505C\u6B62\u5DF2\u6709\u6302\u673A\u3002</p><button type="submit">\u4FDD\u5B58\u767B\u5F55\u8BBE\u7F6E</button></form></section>
</div>
<dialog id="own" aria-labelledby="own-title"><h2 id="own-title">\u4FEE\u6539\u6211\u7684\u5BC6\u7801</h2><form id="password-form"><div class="fields"><div><label for="current-password">\u5F53\u524D\u5BC6\u7801</label><input id="current-password" type="password" autocomplete="current-password" required maxlength="128"></div><div><label for="own-password">\u65B0\u5BC6\u7801</label><input id="own-password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></div></div><p class="muted">\u5BC6\u7801\u4FEE\u6539\u540E\uFF0C\u5168\u90E8\u8BBE\u5907\u9700\u8981\u91CD\u65B0\u767B\u5F55\u3002\u5DF2\u8FD0\u884C\u7684\u6302\u673A\u7EE7\u7EED\u6267\u884C\u3002</p><div class="actions"><button type="submit">\u4FEE\u6539\u5BC6\u7801\u5E76\u91CD\u65B0\u767B\u5F55</button><button id="cancel-password" type="button" class="secondary">\u53D6\u6D88</button></div></form></dialog>
`;
var usersBody = `
<p id="users-denied" class="muted">\u8BF7\u5148\u5728\u7CFB\u7EDF\u7BA1\u7406\u4E2D\u767B\u5F55\u7BA1\u7406\u5458\u3002</p><div id="users-admin" hidden>
<dialog id="defaults-dialog" aria-labelledby="defaults-title"><form id="resource-limits"><h2 id="defaults-title">\u9ED8\u8BA4\u8D44\u6E90\u9650\u5236</h2><div class="fields">
<div><label for="automation-concurrency">\u5355\u6E38\u620F\u8D26\u53F7\u6302\u673A\u5E76\u53D1</label><input id="automation-concurrency" type="number" min="1" step="1" required autofocus></div>
<div><label for="manual-concurrency">\u5355\u6E38\u620F\u8D26\u53F7\u624B\u52A8\u5E76\u53D1</label><input id="manual-concurrency" type="number" min="1" max="${MAX_MANUAL_CONCURRENCY}" step="1" required></div>
<div><label for="default-account-limit">\u6BCF\u4E2A\u7CFB\u7EDF\u7528\u6237\u7684\u9ED8\u8BA4\u6E38\u620F\u8D26\u53F7\u540D\u989D</label><input id="default-account-limit" type="number" min="0" step="1" required></div></div>
<p class="muted">\u4E3B\u52A8\u5237\u65B0\u548C\u6E38\u620F\u64CD\u4F5C\u5171\u7528 1 \u81F3 ${MAX_MANUAL_CONCURRENCY} \u4E2A\u624B\u52A8\u540D\u989D\uFF0C\u8D85\u989D\u63D0\u793A\u300C\u64CD\u4F5C\u9891\u7E41\u300D\u3002\u9875\u9762\u81EA\u52A8\u67E5\u8BE2\u4E0D\u5360\u540D\u989D\u3002\u8C03\u4F4E\u5E76\u53D1\u540E\uFF0C\u5728\u9014\u64CD\u4F5C\u5148\u5B8C\u6210\u3002\u8D26\u53F7\u540D\u989D\u586B 0 \u53EF\u505C\u6B62\u65B0\u589E\u8D26\u53F7\u3002</p>
<div class="actions"><button type="submit">\u4FDD\u5B58\u9ED8\u8BA4\u503C</button><button id="cancel-defaults" type="button" class="secondary">\u53D6\u6D88</button></div></form></dialog>
<div class="table-scroll"><table aria-label="\u7CFB\u7EDF\u7528\u6237\u5217\u8868"><thead><tr><th>\u7528\u6237\u540D</th><th>\u89D2\u8272</th><th>\u72B6\u6001</th><th>\u6700\u8FD1\u767B\u5F55</th><th>\u64CD\u4F5C</th></tr></thead><tbody id="users"></tbody></table></div>
<div class="pager"><span id="users-page-info" role="status" aria-live="polite"></span><label for="users-page-size">\u6BCF\u9875</label><select id="users-page-size"><option value="10">10 \u6761</option><option value="20">20 \u6761</option><option value="50">50 \u6761</option></select><button id="users-prev" type="button">\u4E0A\u4E00\u9875</button><button id="users-next" type="button">\u4E0B\u4E00\u9875</button></div>
<dialog id="edit-dialog" aria-labelledby="edit-title"><form id="edit"><h2 id="edit-title">\u7F16\u8F91\u7528\u6237</h2><div class="fields"><div><label for="edit-role">\u89D2\u8272</label><select id="edit-role"><option value="member">\u666E\u901A\u7528\u6237</option><option value="admin">\u7BA1\u7406\u5458</option></select></div><div><label for="edit-password">\u91CD\u7F6E\u5BC6\u7801\uFF08\u7559\u7A7A\u4FDD\u7559\u539F\u5BC6\u7801\uFF09</label><input id="edit-password" type="password" autocomplete="new-password" minlength="12" maxlength="128"></div><div><label class="check"><input id="edit-enabled" type="checkbox">\u542F\u7528\u7528\u6237</label></div></div>
<section><h2>\u8D44\u6E90\u9650\u5236</h2><div class="fields user-limits">
<div><label for="edit-automation">\u5355\u6E38\u620F\u8D26\u53F7\u6302\u673A\u5E76\u53D1</label><input id="edit-automation" type="number" min="1" step="1"></div>
<div><label for="edit-manual">\u5355\u6E38\u620F\u8D26\u53F7\u624B\u52A8\u5E76\u53D1</label><input id="edit-manual" type="number" min="1" max="${MAX_MANUAL_CONCURRENCY}" step="1"></div>
<div><label for="edit-quota">\u5173\u8054\u6E38\u620F\u8D26\u53F7\u540D\u989D</label><input id="edit-quota" type="number" min="0" step="1"></div></div>
<p class="muted">\u7559\u7A7A\u6CBF\u7528\u9ED8\u8BA4\u503C\u3002\u540D\u989D\u586B 0 \u53EF\u505C\u6B62\u65B0\u589E\u8D26\u53F7\u3002</p></section>
<p class="muted" id="delete-hint" role="status"></p>
<div class="actions"><button type="submit">\u4FDD\u5B58\u7528\u6237</button><button id="revoke" type="button" class="secondary">\u5F3A\u5236\u9000\u51FA\u5168\u90E8\u4F1A\u8BDD</button><button id="transfer" type="button" class="secondary" disabled>\u79FB\u4EA4\u6E38\u620F\u8D26\u53F7</button><button id="delete" type="button" class="danger" disabled>\u5220\u9664\u7528\u6237</button><button id="cancel-edit" type="button" class="secondary">\u53D6\u6D88</button></div></form></dialog>
<dialog id="games-dialog" aria-labelledby="games-title"><form id="games-form"><h2 id="games-title">\u5904\u7406\u5173\u8054\u6E38\u620F\u8D26\u53F7</h2>
<p id="games-summary"></p><div class="fields">
<div id="games-mode-wrap"><label for="games-mode">\u5173\u8054\u6E38\u620F\u8D26\u53F7\u5904\u7406\u65B9\u5F0F</label><select id="games-mode"></select></div>
<div id="games-target-wrap" hidden><label for="games-target">\u63A5\u6536\u7528\u6237</label><select id="games-target"></select></div>
</div><p id="games-note" class="muted" role="status"></p><div class="actions"><button type="submit" id="games-confirm" disabled>\u786E\u8BA4</button><button type="button" id="games-cancel">\u53D6\u6D88</button></div></form></dialog>
<dialog id="create-dialog" aria-labelledby="create-title"><form id="create"><h2 id="create-title">\u65B0\u589E\u7528\u6237</h2><div class="fields"><div><label for="new-user">\u7528\u6237\u540D</label><input id="new-user" autocomplete="off" required pattern="[a-zA-Z0-9_.\\-]{3,40}" maxlength="40"><small>3 \u81F3 40 \u4F4D\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u70B9\u3001\u4E0B\u5212\u7EBF\u6216\u77ED\u6A2A\u7EBF</small></div><div><label for="new-password">\u521D\u59CB\u5BC6\u7801</label><input id="new-password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"><small>12 \u81F3 128 \u4E2A\u5B57\u7B26</small></div><div><label for="new-role">\u89D2\u8272</label><select id="new-role"><option value="member">\u666E\u901A\u7528\u6237</option><option value="admin">\u7BA1\u7406\u5458</option></select></div></div><div class="actions"><button type="submit">\u521B\u5EFA\u7528\u6237</button><button id="cancel-create" type="button" class="secondary">\u53D6\u6D88</button></div></form></dialog>
</div>
`;
var auditBody = `
<p id="logs-denied" class="muted">\u8BF7\u5148\u5728\u7CFB\u7EDF\u7BA1\u7406\u4E2D\u767B\u5F55\u7BA1\u7406\u5458\u3002</p><div id="logs-admin" hidden><p class="muted">\u767B\u5F55\u53CA\u7528\u6237\u7BA1\u7406\u64CD\u4F5C\u8BB0\u5F55\uFF0C\u6700\u591A\u4FDD\u7559\u6700\u8FD1 200 \u6761\u3002</p><div class="table-scroll"><table aria-label="\u7528\u6237\u65E5\u5FD7"><thead><tr><th>\u65F6\u95F4</th><th>\u64CD\u4F5C\u8005</th><th>\u64CD\u4F5C</th><th>\u76EE\u6807</th></tr></thead><tbody id="audit"></tbody></table></div>
<div class="pager"><span id="audit-page-info" role="status" aria-live="polite"></span><label for="audit-page-size">\u6BCF\u9875</label><select id="audit-page-size"><option value="10">10 \u6761</option><option value="20">20 \u6761</option><option value="50">50 \u6761</option></select><button id="audit-prev" type="button">\u4E0A\u4E00\u9875</button><button id="audit-next" type="button">\u4E0B\u4E00\u9875</button></div></div>
<dialog id="clear-audit-dialog" aria-labelledby="clear-audit-title"><h2 id="clear-audit-title">\u6E05\u7406\u7528\u6237\u65E5\u5FD7</h2><p>\u786E\u5B9A\u6E05\u7406\u5168\u90E8\u7528\u6237\u65E5\u5FD7\u5417\uFF1F\u6E05\u7406\u540E\u65E0\u6CD5\u6062\u590D\u3002</p><p class="muted">\u4E0D\u4F1A\u6E05\u7406\u6E38\u620F\u8FD0\u884C\u65E5\u5FD7\uFF0C\u4E5F\u4E0D\u4F1A\u505C\u6B62\u6302\u673A\u3002</p><form id="clear-audit-form"><div class="actions"><button type="submit" class="danger">\u786E\u8BA4\u6E05\u7406</button><button id="cancel-clear-audit" type="button" class="secondary">\u53D6\u6D88</button></div></form></dialog>
`;
var managementScript = `
let editing=null,allUsers=[],userPage=1,pageSize=10,allAudit=[],auditPage=1,auditSize=10,defaults={},countsRequest;
const expandedUsers=new Set();
const userFields=[['edit-automation','automationConcurrency','automationConcurrency'],['edit-manual','manualConcurrency','manualConcurrency'],['edit-quota','gameAccountLimit','accountsPerUser']];
if(typeof makeHelpTip==='function')for(const [id,text] of [
 ['automation-concurrency','\u540C\u4E00\u6E38\u620F\u8D26\u53F7\u7684\u6302\u673A\u5E76\u53D1\u6570\uFF0C\u586B\u5199\u5927\u4E8E\u7B49\u4E8E 1 \u7684\u6574\u6570\u30020 \u4E0D\u53EF\u7528\uFF0C\u9ED8\u8BA4\u503C\u4E0D\u80FD\u7559\u7A7A\u3002'],
 ['manual-concurrency','\u4E3B\u52A8\u5237\u65B0\u4E0E\u624B\u52A8\u6E38\u620F\u64CD\u4F5C\u5171\u7528\u3002\u586B\u5199 1 \u81F3 ${MAX_MANUAL_CONCURRENCY} \u7684\u6574\u6570\uFF0C0 \u4E0D\u53EF\u7528\uFF0C\u9ED8\u8BA4\u503C\u4E0D\u80FD\u7559\u7A7A\u3002'],
 ['default-account-limit','\u586B\u5199\u975E\u8D1F\u6574\u6570\uFF0C\u9ED8\u8BA4\u503C\u4E0D\u80FD\u7559\u7A7A\u30020 \u8868\u793A\u4E0D\u5141\u8BB8\u65B0\u589E\u5173\u8054\uFF0C\u4E0D\u4F1A\u79FB\u9664\u5DF2\u7ECF\u5173\u8054\u7684\u8D26\u53F7\u3002'],
 ['edit-automation','\u586B\u5199\u5927\u4E8E\u7B49\u4E8E 1 \u7684\u6574\u6570\uFF0C0 \u4E0D\u53EF\u7528\uFF1B\u7559\u7A7A\u6CBF\u7528\u7CFB\u7EDF\u9ED8\u8BA4\u6302\u673A\u5E76\u53D1\u3002'],
 ['edit-manual','\u586B\u5199 1 \u81F3 ${MAX_MANUAL_CONCURRENCY} \u7684\u6574\u6570\uFF0C0 \u4E0D\u53EF\u7528\uFF1B\u7559\u7A7A\u6CBF\u7528\u7CFB\u7EDF\u9ED8\u8BA4\u624B\u52A8\u5E76\u53D1\u3002'],
 ['edit-quota','\u586B\u5199\u975E\u8D1F\u6574\u6570\u30020 \u8868\u793A\u7981\u6B62\u65B0\u589E\u5173\u8054\uFF0C\u4E0D\u79FB\u9664\u5DF2\u6709\u8D26\u53F7\uFF1B\u7559\u7A7A\u6CBF\u7528\u9ED8\u8BA4\u540D\u989D\u3002'],
]){
 const input=$(id),label=input?.previousElementSibling;
 if(!input||label?.htmlFor!==input.id)continue;
 const heading=document.createElement('div');heading.className='config-label-line';
 label.before(heading);heading.append(label,makeHelpTip(label.textContent,text));
}
function closeDialog(id){if($(id).open)$(id).close();}
for(const id of ['create-dialog','edit-dialog','own','clear-audit-dialog']){$(id).addEventListener('close',()=>{for(const input of $(id).querySelectorAll('input[type=password]'))input.value='';});}
$('show-password').onclick=()=>{$('password-form').reset();$('own').showModal();};$('cancel-password').onclick=()=>closeDialog('own');
const tabs=[...document.querySelectorAll('[data-general-tab]')];
window.selectGeneralTab=name=>{
 if(!['system','users','logs'].includes(name))return;
 for(const tab of tabs){const selected=tab.dataset.generalTab===name;tab.setAttribute('aria-selected',String(selected));tab.setAttribute('aria-current',selected?'page':'false');tab.tabIndex=selected?0:-1;}
 for(const panel of document.querySelectorAll('[data-general-panel]'))panel.hidden=panel.dataset.generalPanel!==name;
 if(name==='users' && expandedUsers.size && !$('users-admin').hidden)void refreshCounts();
};
for(const tab of tabs){tab.onclick=()=>{window.selectGeneralTab(tab.dataset.generalTab);history.replaceState(null,'','#general-'+tab.dataset.generalTab);};tab.onkeydown=event=>{let i=tabs.indexOf(tab);if(event.key==='ArrowRight')i=(i+1)%tabs.length;else if(event.key==='ArrowLeft')i=(i+tabs.length-1)%tabs.length;else if(event.key==='Home')i=0;else if(event.key==='End')i=tabs.length-1;else return;event.preventDefault();tabs[i].click();tabs[i].focus({preventScroll:true});};}
function cells(row,values){for(const value of values){const td=document.createElement('td');td.textContent=value;row.append(td);}}
function renderAudit(){
 const pages=Math.max(1,Math.ceil(allAudit.length/auditSize));auditPage=Math.min(Math.max(1,auditPage),pages);$('audit').replaceChildren();
 for(const entry of allAudit.slice((auditPage-1)*auditSize,auditPage*auditSize)){const tr=document.createElement('tr');cells(tr,[new Date(entry.at).toLocaleString('zh-CN'),entry.actor,entry.action,entry.target||'\u2014']);$('audit').append(tr);}
 if(!allAudit.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=4;td.textContent='\u6682\u65E0\u7528\u6237\u65E5\u5FD7';tr.append(td);$('audit').append(tr);}
 $('audit-page-info').textContent='\u7B2C '+auditPage+' / '+pages+' \u9875\uFF0C\u5171 '+allAudit.length+' \u6761\u65E5\u5FD7';$('audit-prev').disabled=auditPage===1;$('audit-next').disabled=auditPage===pages;$('clear-audit').disabled=!allAudit.length;
}
$('audit-prev').onclick=()=>{auditPage--;renderAudit();};$('audit-next').onclick=()=>{auditPage++;renderAudit();};$('audit-page-size').onchange=()=>{auditSize=Number($('audit-page-size').value);auditPage=1;renderAudit();};
$('clear-audit').onclick=()=>{$('clear-audit-dialog').showModal();};$('cancel-clear-audit').onclick=()=>closeDialog('clear-audit-dialog');
work($('clear-audit-form'),async()=>{const result=await api('/api/system/audit/clear','POST',{confirm:true});closeDialog('clear-audit-dialog');auditPage=1;message('\u5DF2\u6E05\u7406 '+result.removed+' \u6761\u7528\u6237\u65E5\u5FD7');await load();});
function displayCounts(count){return '\u5DF2\u6DFB\u52A0\u6E38\u620F\u8D26\u53F7 '+count.added+' \u4E2A \xB7 \u6B63\u5728\u6258\u7BA1 '+count.hosting+' \u4E2A';}
function refreshCounts(){
 if(countsRequest)return countsRequest;
 const requester=state?.user?.id;
 countsRequest=api('/api/system/users?view=game-counts').then(({counts,handoff})=>{
   if(state?.user?.id!==requester||$('users-admin').hidden)return;
   for(const el of $('users').querySelectorAll('[data-count-owner]')){
     const count=counts[el.dataset.countOwner];el.textContent=count?displayCounts(count):'\u7528\u6237\u5DF2\u79FB\u9664';
   }
   if(!$('edit-dialog').open)return;
   const count=counts[editing];
   const user=allUsers.find(u=>u.id===editing);
   const lastAdmin=user?.role==='admin'&&user.enabled&&!allUsers.some(u=>u.id!==editing&&u.role==='admin'&&u.enabled);
   $('delete').disabled=!count||lastAdmin;
   const continuing=handoff?.source===editing;
   $('transfer').disabled=!continuing&&(!count?.added||!allUsers.some(u=>u.id!==editing));
   $('transfer').textContent=continuing?'\u7EE7\u7EED\u4E0A\u6B21\u4EA4\u63A5':'\u79FB\u4EA4\u6E38\u620F\u8D26\u53F7';
   $('delete-hint').textContent=!count?'\u7528\u6237\u5DF2\u79FB\u9664':displayCounts(count)+(continuing?'\u3002\u4EA4\u63A5\u5C1A\u5F85\u5B8C\u6210\u3002':lastAdmin?'\u3002\u7CFB\u7EDF\u987B\u4FDD\u7559\u4E00\u540D\u542F\u7528\u7684\u7BA1\u7406\u5458\u3002':'');
 }).catch(error=>{
   for(const el of $('users').querySelectorAll('[data-count-owner]'))el.textContent='\u7EDF\u8BA1\u8BFB\u53D6\u5931\u8D25\uFF0C\u91CD\u65B0\u5C55\u5F00\u53EF\u91CD\u8BD5';
   if($('edit-dialog').open){$('delete').disabled=$('transfer').disabled=true;$('delete-hint').textContent='\u6682\u65F6\u65E0\u6CD5\u6838\u5BF9\u8D26\u53F7\u5F52\u5C5E\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u540E\u518D\u8BD5\u3002';}
   report(error);
 }).finally(()=>{countsRequest=null;});
 return countsRequest;
}
function openUser(user){
 editing=user.id;closeDialog('create-dialog');$('edit-title').textContent='\u7F16\u8F91\u7528\u6237 \xB7 '+user.username;
 $('edit-role').value=user.role;$('edit-enabled').checked=user.enabled;$('edit-password').value='';
 for(const [id,key,base] of userFields){$(id).value=user[key]??'';$(id).placeholder='\u9ED8\u8BA4 '+defaults[base];}
 $('delete').disabled=$('transfer').disabled=true;$('delete-hint').textContent='\u6B63\u5728\u6838\u5BF9\u5173\u8054\u8D26\u53F7\u2026';
 $('edit-dialog').showModal();void refreshCounts();
}
function renderUsers(){
 const pages=Math.max(1,Math.ceil(allUsers.length/pageSize));userPage=Math.min(Math.max(1,userPage),pages);$('users').replaceChildren();
 for(const user of allUsers.slice((userPage-1)*pageSize,userPage*pageSize)){
   const tr=document.createElement('tr');cells(tr,[user.username,user.role==='admin'?'\u7BA1\u7406\u5458':'\u666E\u901A\u7528\u6237',user.enabled?'\u542F\u7528':'\u7981\u7528',user.lastLoginAt?new Date(user.lastLoginAt).toLocaleString('zh-CN'):'\u5C1A\u672A\u767B\u5F55']);
   const td=document.createElement('td'),b=document.createElement('button');b.textContent='\u7F16\u8F91';b.className='secondary';b.onclick=()=>openUser(user);td.append(b);tr.append(td);
   const detailRow=document.createElement('tr'),cell=document.createElement('td'),toggle=document.createElement('button'),stats=document.createElement('span');
   cell.colSpan=5;cell.className='user-game-counts';stats.dataset.countOwner=user.id;stats.setAttribute('role','status');stats.textContent='\u6B63\u5728\u8BFB\u53D6\u2026';
   detailRow.id='sys-games-'+user.id;toggle.type='button';toggle.className='user-games-toggle';toggle.setAttribute('aria-label',user.username+'\u7684\u5173\u8054\u6E38\u620F\u8D26\u53F7');
   toggle.setAttribute('aria-controls',detailRow.id);
   function show(open){detailRow.hidden=!open;toggle.setAttribute('aria-expanded',String(open));toggle.textContent=open?'\u25BE':'\u25B8';toggle.title=open?'\u6536\u8D77\u5173\u8054\u6E38\u620F\u8D26\u53F7':'\u5C55\u5F00\u5173\u8054\u6E38\u620F\u8D26\u53F7';}
   show(expandedUsers.has(user.id));
   toggle.onclick=()=>{const open=detailRow.hidden;show(open);if(open){expandedUsers.add(user.id);void refreshCounts();}else expandedUsers.delete(user.id);};
   td.append(toggle);cell.append(stats);detailRow.append(cell);$('users').append(tr,detailRow);
 }
 if($('users').querySelector('[aria-expanded="true"]'))void refreshCounts();
 if(!allUsers.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=5;td.textContent='\u6682\u65E0\u7CFB\u7EDF\u7528\u6237';tr.append(td);$('users').append(tr);}
 $('users-page-info').textContent='\u7B2C '+userPage+' / '+pages+' \u9875\uFF0C\u5171 '+allUsers.length+' \u4E2A\u7528\u6237';$('users-prev').disabled=userPage===1;$('users-next').disabled=userPage===pages;
}
$('users-prev').onclick=()=>{userPage--;renderUsers();};$('users-next').onclick=()=>{userPage++;renderUsers();};$('users-page-size').onchange=()=>{pageSize=Number($('users-page-size').value);userPage=1;renderUsers();};
$('show-create').onclick=()=>{closeDialog('edit-dialog');$('create').reset();$('create-dialog').showModal();};$('cancel-create').onclick=()=>closeDialog('create-dialog');
$('show-defaults').onclick=()=>{
 $('automation-concurrency').value=defaults.automationConcurrency;
 $('manual-concurrency').value=defaults.manualConcurrency;
 $('default-account-limit').value=defaults.accountsPerUser;
 $('defaults-dialog').showModal();
};
$('cancel-defaults').onclick=()=>closeDialog('defaults-dialog');
async function load(){
 state=await api('/api/auth/status');
 $('setup-form').hidden=state.initialized;
 $('inline-login').hidden=!state.initialized||state.authenticated;
 $('logout').hidden=$('show-password').hidden=!state.authenticated;if(!state.authenticated)closeDialog('own');
 $('admin').hidden=!state.authenticated||state.user.role!=='admin';
 const canManage=state.authenticated&&state.user.role==='admin';
 const resourcePanel=document.getElementById('admin-resource-panel');
 if(resourcePanel){
   const revealed=resourcePanel.hidden&&canManage;
   resourcePanel.hidden=!canManage;
   if(revealed&&!document.getElementById('tab-general').classList.contains('hidden'))void refreshResourceVersion('read',true);
 }
 for(const kind of ['users','logs']){
   $(kind+'-admin').hidden=$(kind+'-actions').hidden=!canManage;
   $(kind+'-denied').hidden=canManage;
   $(kind+'-denied').textContent=state.authenticated?'\u4EC5\u7BA1\u7406\u5458\u53EF\u67E5\u770B\u6B64\u6A21\u5757\u3002':'\u8BF7\u5148\u5728\u7CFB\u7EDF\u7BA1\u7406\u4E2D\u767B\u5F55\u7BA1\u7406\u5458\u3002';
 }
 if(!canManage){allUsers=[];expandedUsers.clear();userPage=1;$('users').replaceChildren();$('audit').replaceChildren();allAudit=[];auditPage=1;$('show-defaults').disabled=true;$('clear-audit').disabled=true;closeDialog('defaults-dialog');closeDialog('games-dialog');closeDialog('edit-dialog');closeDialog('create-dialog');closeDialog('clear-audit-dialog');}
 if(!state.authenticated){$('identity').textContent=state.initialized?'\u7CFB\u7EDF\u7BA1\u7406\u5C1A\u672A\u767B\u5F55':'\u5C1A\u672A\u521B\u5EFA\u7CFB\u7EDF\u7BA1\u7406\u5458';$('users').replaceChildren();$('audit').replaceChildren();return;}
 $('identity').textContent=state.user.displayName+' \xB7 '+(state.user.role==='admin'?'\u7BA1\u7406\u5458':'\u666E\u901A\u7528\u6237')+' \xB7 \u767B\u5F55\u6709\u6548\u81F3 '+new Date(state.expiresAt).toLocaleString('zh-CN');
 $('admin').hidden=state.user.role!=='admin';if(state.user.role!=='admin')return;
 const [settings,list,history]=await Promise.all([api('/api/system/settings'),api('/api/system/users'),api('/api/system/audit')]);
 defaults=settings.resourceLimits;
 $('show-defaults').disabled=!defaults;
 $('enabled').checked=settings.enabled;allUsers=list.users;renderUsers();
 allAudit=history.entries;renderAudit();
}
$('setup-command').textContent='node tools/system-admin.mjs setup-code '+location.origin;
work($('resource-limits'),async()=>{
 const saved=await api('/api/system/resource-limits','POST',{automationConcurrency:$('automation-concurrency').valueAsNumber,
   manualConcurrency:$('manual-concurrency').valueAsNumber,accountsPerUser:$('default-account-limit').valueAsNumber});
 defaults=saved.resourceLimits;
 closeDialog('defaults-dialog');
 if(saved.manualPolicy)window.dispatchEvent(new CustomEvent('cw-manual-policy',{detail:saved.manualPolicy}));
 message('\u8D44\u6E90\u9650\u5236\u5DF2\u751F\u6548');await load();
});
work($('setup-form'),async()=>{
 const username=$('setup-user').value,password=$('setup-password').value;
 await api('/api/auth/bootstrap','POST',{username,password,passwordConfirm:$('setup-confirm').value,setupCode:$('setup-code').value.trim()});
 $('setup-form').reset();
 try { await api('/api/auth/login','POST',{username,password}); }
 catch(error) { await load(); throw Error('\u7BA1\u7406\u5458\u5DF2\u521B\u5EFA\u3002\u8BF7\u767B\u5F55\u7CFB\u7EDF\u7BA1\u7406\u3002'+error.message); }
 window.systemAuth.changeIdentity();
});
work($('inline-login'),async()=>{await api('/api/auth/login','POST',{username:$('login-user').value,password:$('login-password').value});window.systemAuth.changeIdentity();});
work($('settings'),async()=>{if(!$('enabled').checked&&!confirm('\u5173\u95ED\u540E\uFF0C\u672A\u767B\u5F55\u8BBF\u95EE\u8005\u53EF\u4EE5\u4F7F\u7528\u72EC\u7ACB\u8BBF\u5BA2\u8D26\u53F7\u533A\uFF0C\u4E0D\u80FD\u8BBF\u95EE\u7CFB\u7EDF\u7528\u6237\u7684\u6E38\u620F\u8D26\u53F7\u3002\u786E\u8BA4\u5173\u95ED\uFF1F'))return;await api('/api/system/settings','POST',{enabled:$('enabled').checked});message('\u767B\u5F55\u8BBE\u7F6E\u5DF2\u4FDD\u5B58\uFF0C\u7ACB\u5373\u751F\u6548');await load();});
work($('create'),async()=>{await api('/api/system/users','POST',{username:$('new-user').value,password:$('new-password').value,role:$('new-role').value});$('create').reset();closeDialog('create-dialog');userPage=Number.MAX_SAFE_INTEGER;message('\u7528\u6237\u5DF2\u521B\u5EFA');await load();});
work($('edit'),async()=>{
 const user=allUsers.find(u=>u.id===editing),body={};
 if(user.role!==$('edit-role').value)body.role=$('edit-role').value;
 if(user.enabled!==$('edit-enabled').checked)body.enabled=$('edit-enabled').checked;
 if($('edit-password').value)body.password=$('edit-password').value;
 for(const [id,key] of userFields){const value=$(id).value===''?null:$(id).valueAsNumber;if(value!==(user[key]??null))body[key]=value;}
 if(!Object.keys(body).length){closeDialog('edit-dialog');return;}
 const result=await api('/api/system/users/'+editing,'PATCH',body);
 if(result.manualPolicy)window.dispatchEvent(new CustomEvent('cw-manual-policy',{detail:result.manualPolicy}));
 closeDialog('edit-dialog');message(result.sessionsInvalidated?'\u7528\u6237\u5DF2\u66F4\u65B0\uFF0C\u539F\u4F1A\u8BDD\u5DF2\u5931\u6548':'\u7528\u6237\u8D44\u6E90\u9650\u5236\u5DF2\u751F\u6548');await load();
});
$('cancel-edit').onclick=()=>closeDialog('edit-dialog');
$('revoke').onclick=async()=>{try{await api('/api/system/users/'+editing+'/revoke','POST',{});closeDialog('edit-dialog');message('\u8BE5\u7528\u6237\u5168\u90E8\u4F1A\u8BDD\u5DF2\u9000\u51FA');await load();}catch(e){report(e);}};
let disposition,submittingGames=false;
const gameModes={'transfer':'\u79FB\u4EA4\u6E38\u620F\u8D26\u53F7','transfer-delete':'\u79FB\u4EA4\u6E38\u620F\u8D26\u53F7\u5E76\u5220\u9664\u7528\u6237','remove-delete':'\u5220\u9664\u7528\u6237\u53CA\u63A7\u5236\u53F0\u5173\u8054\u8D26\u53F7'};
function showDisposition(){
 const mode=$('games-mode').value, move=mode.startsWith('transfer'),target=$('games-target');
 $('games-target-wrap').hidden=!move;target.required=move;
 $('games-confirm').disabled=!mode||move&&!target.value;
 $('games-confirm').textContent=mode?'\u786E\u8BA4'+gameModes[mode]:'\u786E\u8BA4';
 $('games-confirm').classList.toggle('danger',mode.endsWith('delete'));
 $('games-note').textContent=move?'\u4EA4\u63A5\u65F6\u505C\u6B62\u6258\u7BA1\uFF0C\u63A5\u6536\u65B9\u53EF\u6309\u9700\u6062\u590D\u3002\u79FB\u4EA4\u53EF\u4EE5\u8D85\u8FC7\u63A5\u6536\u65B9\u7684\u8D26\u53F7\u540D\u989D\u3002':mode==='remove-delete'&&disposition?.added?'\u5C06\u505C\u6B62\u6258\u7BA1\u5E76\u79FB\u9664\u8FD9\u4E9B\u6E38\u620F\u8D26\u53F7\u7684\u63A7\u5236\u53F0\u6863\u6848\u3002\u6E38\u620F\u5185\u89D2\u8272\u4FDD\u7559\u3002':'';
}
async function openDisposition(deleting){
 const source=editing,user=allUsers.find(u=>u.id===source);
 try{
   const preview=await api('/api/system/users/'+source+'/game-accounts');
   if(editing!==source||!$('edit-dialog').open||$('games-dialog').open)return;
   disposition={...preview,source};
   const pending=preview.pending, modes=pending?[pending.mode]:deleting?(preview.added?['','transfer-delete','remove-delete']:['remove-delete']):['transfer'];
   const mode=$('games-mode'),target=$('games-target');
   mode.replaceChildren(...modes.map(v=>new Option(v?gameModes[v]:'\u8BF7\u9009\u62E9\u5904\u7406\u65B9\u5F0F',v)));mode.disabled=!!pending;
   $('games-mode-wrap').hidden=modes.length===1;
   target.replaceChildren(new Option('\u8BF7\u9009\u62E9\u63A5\u6536\u7528\u6237',''),...allUsers.filter(u=>u.id!==source).map(u=>new Option(u.username+(u.enabled?'':'\uFF08\u5DF2\u505C\u7528\uFF09'),u.id)));
   target.value=pending?.target||'';target.disabled=!!pending;
   $('games-title').textContent=pending?'\u7EE7\u7EED\u4E0A\u6B21\u4EA4\u63A5':deleting?'\u5220\u9664\u7CFB\u7EDF\u7528\u6237':'\u79FB\u4EA4\u6E38\u620F\u8D26\u53F7';
   $('games-summary').textContent=user.username+' \xB7 \u5DF2\u5173\u8054 '+preview.added+' \u4E2A\u6E38\u620F\u8D26\u53F7';
   showDisposition();$('games-dialog').showModal();
 }catch(error){report(error);}
}
$('games-mode').onchange=$('games-target').onchange=showDisposition;
$('transfer').onclick=()=>openDisposition(false);$('delete').onclick=()=>openDisposition(true);
$('games-cancel').onclick=()=>closeDialog('games-dialog');
$('games-dialog').addEventListener('cancel',event=>{if(submittingGames)event.preventDefault();});
work($('games-form'),async()=>{
 const {source,selection}=disposition,mode=$('games-mode').value,target=mode.startsWith('transfer')?$('games-target').value:null;
 if(submittingGames||!mode||mode.startsWith('transfer')&&!target)return;
 submittingGames=true;$('games-mode').disabled=$('games-target').disabled=$('games-cancel').disabled=true;
 try {
   const result=await api('/api/system/users/'+source+'/game-accounts','POST',{mode,target,selection,confirm:true});
   expandedUsers.delete(source);closeDialog('games-dialog');closeDialog('edit-dialog');
   message(result.mode==='remove-delete'?'\u7528\u6237\u5DF2\u5220\u9664\uFF0C\u5DF2\u79FB\u9664 '+result.count+' \u4E2A\u63A7\u5236\u53F0\u8D26\u53F7':'\u5DF2\u79FB\u4EA4 '+result.count+' \u4E2A\u6E38\u620F\u8D26\u53F7'+(result.mode==='transfer-delete'?'\uFF0C\u539F\u7CFB\u7EDF\u7528\u6237\u5DF2\u5220\u9664':''));
   await load();
 }finally{
   submittingGames=false;$('games-cancel').disabled=false;$('games-mode').disabled=$('games-target').disabled=!!disposition.pending;
 }
});
$('logout').onclick=async()=>{try{await api('/api/auth/logout','POST',{});if(state.enabled)window.systemAuth.expire();else window.systemAuth.changeIdentity();}catch(e){report(e);}};
work($('password-form'),async()=>{await api('/api/auth/password','POST',{currentPassword:$('current-password').value,password:$('own-password').value});if(state.enabled)window.systemAuth.expire(true);else window.systemAuth.changeIdentity();});
load().catch(e=>message(e.message,true));
setInterval(async()=>{try{const s=await api('/api/auth/status');if(s.authenticated!==state?.authenticated||s.initialized!==state?.initialized)await load();}catch{/* \u4E0B\u6B21\u8F6E\u8BE2\u518D\u6B21\u68C0\u67E5\u8BA4\u8BC1\u72B6\u6001\u3002 */}},5000);
`;
var systemManagementMarkup = managementBody.replaceAll('id="', 'id="sys-').replaceAll('for="', 'for="sys-').replaceAll('aria-labelledby="', 'aria-labelledby="sys-');
var systemUsersMarkup = usersBody.replaceAll('id="', 'id="sys-').replaceAll('for="', 'for="sys-').replaceAll('aria-labelledby="', 'aria-labelledby="sys-');
var systemAuditMarkup = auditBody.replaceAll('id="', 'id="sys-').replaceAll('for="', 'for="sys-').replaceAll('aria-labelledby="', 'aria-labelledby="sys-');
var systemManagementScript = "(()=>{" + common("sys-") + managementScript + "})();";

// src/ui/pages.tsx
function Panel({ title, help, titleAfter, collapseId, children }) {
  return /* @__PURE__ */ React10.createElement(Card, null, /* @__PURE__ */ React10.createElement(CardHeader, null, /* @__PURE__ */ React10.createElement(CardTitle, { className: "title-with-help" }, title, help && /* @__PURE__ */ React10.createElement(HelpTip, { title }, help), titleAfter, collapseId && /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "ghost", className: "panel-toggle", "data-panel-toggle": collapseId, "aria-controls": collapseId, "aria-expanded": "false" }, "\u5C55\u5F00"))), /* @__PURE__ */ React10.createElement(CardContent, { id: collapseId, hidden: !!collapseId }, children));
}
function Option({ id, label, checked = false }) {
  return /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Switch, { id, "data-local-switch": "", defaultChecked: checked, className: "p-0" }), /* @__PURE__ */ React10.createElement("label", { htmlFor: id }, label));
}
function giftCodesPage() {
  const sections2 = [["redeem", "\u5151\u6362"], ["library", "\u793C\u5305\u5E93"], ["records", "\u5151\u6362\u8BB0\u5F55"]];
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement(Card, null, /* @__PURE__ */ React10.createElement("nav", { className: "config-subtabs segmented-tabs gift-section-tabs", role: "tablist", "aria-label": "\u793C\u5305" }, sections2.map(([id, label], index) => /* @__PURE__ */ React10.createElement(
    "button",
    {
      key: id,
      type: "button",
      role: "tab",
      id: "gift-tab-" + id,
      "data-gift-section": id,
      "aria-controls": "gift-section-" + id,
      "aria-selected": index === 0,
      tabIndex: index === 0 ? 0 : -1
    },
    label
  ))), /* @__PURE__ */ React10.createElement(CardContent, { className: "gift-card-content" }, /* @__PURE__ */ React10.createElement("section", { id: "gift-section-redeem", role: "tabpanel", "aria-labelledby": "gift-tab-redeem" }, /* @__PURE__ */ React10.createElement(CardTitle, { className: "title-with-help" }, "\u793C\u5305\u5151\u6362", /* @__PURE__ */ React10.createElement(HelpTip, { title: "\u793C\u5305\u5151\u6362" }, "\u9009\u62E9\u8D26\u53F7\u540E\u6838\u5BF9\u672C\u8F6E\u6E05\u5355\u3002\u5019\u9009\u7801\u6765\u81EA\u7801\u5E93\uFF0C\u81F3\u5C11\u6709\u4E00\u4E2A\u6240\u9009\u89D2\u8272\u53EF\u5C1D\u8BD5\u65F6\u624D\u663E\u793A\u3002")), /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { variant: "outline", size: "sm", id: "gift-select-all" }, "\u5168\u9009"), /* @__PURE__ */ React10.createElement(Button, { variant: "outline", size: "sm", id: "gift-select-none" }, "\u6E05\u7A7A"), /* @__PURE__ */ React10.createElement("span", { id: "gift-selected-count", className: "dim", role: "status" })), /* @__PURE__ */ React10.createElement("div", { id: "gift-account-list", className: "gift-account-list", role: "group", "aria-label": "\u5151\u6362\u8D26\u53F7" }), /* @__PURE__ */ React10.createElement("div", { className: "choice-field" }, /* @__PURE__ */ React10.createElement("label", { htmlFor: "gift-code-input" }, "\u624B\u586B\u793C\u5305\u7801"), /* @__PURE__ */ React10.createElement("textarea", { id: "gift-code-input", rows: 3, maxLength: 12e3, className: "w-full", placeholder: "\u6362\u884C\u6216\u9017\u53F7\u5206\u9694\uFF0C\u6BCF\u6279\u6700\u591A 100 \u4E2A" })), /* @__PURE__ */ React10.createElement("div", { className: "bar gift-redeem-controls" }, /* @__PURE__ */ React10.createElement(Button, { type: "button", variant: "outline", size: "sm", id: "gift-load-candidates", disabled: true }, "\u67E5\u770B\u5019\u9009\u7801"), /* @__PURE__ */ React10.createElement(Button, { type: "button", variant: "outline", size: "sm", id: "gift-check-plan", disabled: true }, "\u6838\u5BF9\u672C\u8F6E"), /* @__PURE__ */ React10.createElement(Button, { type: "button", id: "gift-code-start", size: "sm", disabled: true }, "\u5F00\u59CB\u5151\u6362"), /* @__PURE__ */ React10.createElement("span", { id: "gift-draft-count", className: "dim", role: "status" }), /* @__PURE__ */ React10.createElement(Button, { type: "button", variant: "ghost", size: "sm", id: "gift-clear-picks", hidden: true }, "\u6E05\u7A7A\u5DF2\u52A0\u5165\u7684\u7801")), /* @__PURE__ */ React10.createElement("p", { id: "gift-plan-summary", role: "status" }), /* @__PURE__ */ React10.createElement("ul", { id: "gift-plan-rows", className: "gift-plan-rows", hidden: true }), /* @__PURE__ */ React10.createElement("label", { id: "gift-retry-row", className: "gift-retry-row", hidden: true }, /* @__PURE__ */ React10.createElement("input", { type: "checkbox", id: "gift-retry" }), " \u6761\u4EF6\u6062\u590D\u540E\u91CD\u8BD5\u624B\u586B\u7684\u53D7\u9650\u7801"), /* @__PURE__ */ React10.createElement("p", { id: "gift-login-warning", className: "dim", hidden: true }, "\u5F00\u59CB\u540E\u4F1A\u767B\u5F55\u672C\u8F6E\u6240\u9700\u7684\u672A\u8FDE\u63A5\u8D26\u53F7\uFF0C\u53EF\u80FD\u9876\u6389\u8BE5\u8D26\u53F7\u7684\u6E38\u620F\u8FDE\u63A5\u3002"), /* @__PURE__ */ React10.createElement("div", { id: "gift-code-state", role: "status" })), /* @__PURE__ */ React10.createElement("section", { id: "gift-section-library", role: "tabpanel", "aria-labelledby": "gift-tab-library", hidden: true }, /* @__PURE__ */ React10.createElement("div", { className: "bar gift-library-heading" }, /* @__PURE__ */ React10.createElement(CardTitle, null, "\u793C\u5305\u7801\u5E93"), /* @__PURE__ */ React10.createElement(Button, { type: "button", variant: "outline", size: "sm", id: "gift-library-refresh" }, "\u5237\u65B0\u7801\u5E93"), /* @__PURE__ */ React10.createElement(Button, { type: "button", variant: "outline", size: "sm", id: "gift-library-add" }, "\u6279\u91CF\u5F55\u5165"), /* @__PURE__ */ React10.createElement(Button, { type: "button", variant: "outline", size: "sm", id: "gift-library-sources-toggle", "aria-controls": "gift-library-sources", "aria-expanded": false }, "\u6E20\u9053\u5217\u8868")), /* @__PURE__ */ React10.createElement("p", { id: "gift-library-status", className: "dim", role: "status" }, "\u6BCF\u5C0F\u65F6\u6574\u70B9\u540C\u6B65\uFF08\u5317\u4EAC\u65F6\u95F4\uFF09"), /* @__PURE__ */ React10.createElement("div", { id: "gift-library-sources", hidden: true }), /* @__PURE__ */ React10.createElement("div", { className: "bar gift-library-filters" }, /* @__PURE__ */ React10.createElement(Input, { id: "gift-library-search", type: "search", placeholder: "\u641C\u7D22\u793C\u5305\u7801", "aria-label": "\u641C\u7D22\u793C\u5305\u7801" }), /* @__PURE__ */ React10.createElement("select", { id: "gift-library-filter", className: "config-select", "aria-label": "\u7B5B\u9009\u793C\u5305\u7801\u6765\u6E90", defaultValue: "all" }, /* @__PURE__ */ React10.createElement("option", { value: "all" }, "\u5168\u90E8\u6765\u6E90"), /* @__PURE__ */ React10.createElement("option", { value: "public" }, "\u516C\u5171"), /* @__PURE__ */ React10.createElement("option", { value: "manual" }, "\u624B\u5F55")), /* @__PURE__ */ React10.createElement("select", { id: "gift-library-state-filter", className: "config-select", "aria-label": "\u7B5B\u9009\u793C\u5305\u7801\u72B6\u6001", defaultValue: "all" }, /* @__PURE__ */ React10.createElement("option", { value: "all" }, "\u5168\u90E8\u72B6\u6001"), /* @__PURE__ */ React10.createElement("option", { value: "new" }, "\u4ECA\u65E5\u65B0\u589E"), /* @__PURE__ */ React10.createElement("option", { value: "active" }, "\u5F53\u524D\u5728\u5E93"), /* @__PURE__ */ React10.createElement("option", { value: "history" }, "\u5386\u53F2\u6216\u8FC7\u671F"))), /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", id: "gift-library-pick", disabled: true }, "\u52A0\u5165\u672C\u8F6E"), /* @__PURE__ */ React10.createElement("span", { className: "dim", id: "gift-library-count", role: "status" })), /* @__PURE__ */ React10.createElement("table", { className: "gift-data-table gift-library-table" }, /* @__PURE__ */ React10.createElement("thead", null, /* @__PURE__ */ React10.createElement("tr", null, ["\u793C\u5305\u7801", "\u6765\u6E90", "\u6709\u6548\u671F", "\u540C\u6B65\u65F6\u95F4"].map((t) => /* @__PURE__ */ React10.createElement("th", { key: t, scope: "col" }, t)))), /* @__PURE__ */ React10.createElement("tbody", { id: "gift-library-rows" })), /* @__PURE__ */ React10.createElement("div", { className: "bar gift-pager", role: "group", "aria-label": "\u793C\u5305\u5E93\u5206\u9875" }, /* @__PURE__ */ React10.createElement(Button, { variant: "outline", size: "sm", id: "gift-library-prev", disabled: true }, "\u4E0A\u4E00\u9875"), /* @__PURE__ */ React10.createElement("span", { id: "gift-library-page", role: "status" }), /* @__PURE__ */ React10.createElement(Button, { variant: "outline", size: "sm", id: "gift-library-next", disabled: true }, "\u4E0B\u4E00\u9875"))), /* @__PURE__ */ React10.createElement("section", { id: "gift-section-records", role: "tabpanel", "aria-labelledby": "gift-tab-records", hidden: true }, /* @__PURE__ */ React10.createElement(CardTitle, null, "\u5151\u6362\u8BB0\u5F55"), /* @__PURE__ */ React10.createElement("div", { className: "bar gift-record-controls" }, /* @__PURE__ */ React10.createElement("select", { id: "gift-record-account", className: "config-select", "aria-label": "\u7B5B\u9009\u8D26\u53F7" }), /* @__PURE__ */ React10.createElement("select", { id: "gift-record-filter", className: "config-select", "aria-label": "\u7B5B\u9009\u72B6\u6001", defaultValue: "all" }, /* @__PURE__ */ React10.createElement("option", { value: "all" }, "\u5168\u90E8\u72B6\u6001"), /* @__PURE__ */ React10.createElement("option", { value: "success" }, "\u5151\u6362\u6210\u529F"), /* @__PURE__ */ React10.createElement("option", { value: "used" }, "\u5DF2\u5904\u7406"), /* @__PURE__ */ React10.createElement("option", { value: "rejected" }, "\u53D7\u9650"), /* @__PURE__ */ React10.createElement("option", { value: "unknown" }, "\u5F85\u786E\u8BA4"), /* @__PURE__ */ React10.createElement("option", { value: "skipped" }, "\u672A\u53D1\u9001"), /* @__PURE__ */ React10.createElement("option", { value: "pending" }, "\u5F85\u5151\u6362 / \u5151\u6362\u4E2D")), /* @__PURE__ */ React10.createElement(Button, { id: "gift-export", type: "button", size: "sm", variant: "outline", disabled: true }, "\u5BFC\u51FA")), /* @__PURE__ */ React10.createElement("table", { className: "gift-data-table gift-record-table" }, /* @__PURE__ */ React10.createElement("thead", null, /* @__PURE__ */ React10.createElement("tr", null, ["\u793C\u5305\u7801", "\u72B6\u6001", "\u7ED3\u679C", "\u65F6\u95F4"].map((t) => /* @__PURE__ */ React10.createElement("th", { key: t, scope: "col" }, t)))), /* @__PURE__ */ React10.createElement("tbody", { id: "gift-code-history" })), /* @__PURE__ */ React10.createElement("div", { className: "bar gift-pager", role: "group", "aria-label": "\u5151\u6362\u8BB0\u5F55\u5206\u9875" }, /* @__PURE__ */ React10.createElement(Button, { variant: "outline", size: "sm", id: "gift-prev", disabled: true }, "\u4E0A\u4E00\u9875"), /* @__PURE__ */ React10.createElement("span", { id: "gift-page", role: "status" }), /* @__PURE__ */ React10.createElement(Button, { variant: "outline", size: "sm", id: "gift-next", disabled: true }, "\u4E0B\u4E00\u9875"))))));
}
function overviewPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement("div", { className: "grid gap-2" }, /* @__PURE__ */ React10.createElement(Panel, { title: "\u8FD0\u884C\u6982\u89C8", help: "\u6309\u529F\u80FD\u5206\u522B\u67E5\u770B\u5F53\u524D\u8FDB\u5EA6\u4E0E\u5F53\u524D\u6761\u4EF6\u3002\u8FD9\u91CC\u53EA\u8BFB\u5C55\u793A\uFF1B\u5F00\u5173\u4ECD\u5728\u6302\u673A\u9875\u8BBE\u7F6E\u3002" }, /* @__PURE__ */ React10.createElement("div", { className: "bar overview-task-filter" }, /* @__PURE__ */ React10.createElement(Input, { id: "overview-task-search", className: "w-48", type: "search", "aria-label": "\u67E5\u627E\u8FD0\u884C\u72B6\u6001", placeholder: "\u529F\u80FD\u540D\u79F0\u6216\u72B6\u6001" }), /* @__PURE__ */ React10.createElement("label", { htmlFor: "overview-task-filter" }, "\u663E\u793A"), /* @__PURE__ */ React10.createElement("select", { id: "overview-task-filter", defaultValue: "enabled" }, /* @__PURE__ */ React10.createElement("option", { value: "enabled" }, "\u5DF2\u5F00\u542F"), /* @__PURE__ */ React10.createElement("option", { value: "issues" }, "\u5F02\u5E38 / \u53D7\u603B\u63A7\u9650\u5236"), /* @__PURE__ */ React10.createElement("option", { value: "all" }, "\u5168\u90E8\u9879\u76EE"))), /* @__PURE__ */ React10.createElement("p", { id: "overview-task-summary", className: "dim", role: "status" }, "\u7B49\u5F85\u8BFB\u53D6\u8FD0\u884C\u72B6\u6001"), /* @__PURE__ */ React10.createElement("div", { id: "overview-task-groups" }), /* @__PURE__ */ React10.createElement("details", { id: "daily-resource-panel", className: "overview-task-group daily-resource-panel" }, /* @__PURE__ */ React10.createElement("summary", null, "\u4ECA\u65E5\u7EDF\u8BA1"), /* @__PURE__ */ React10.createElement("p", { id: "daily-resource-status", className: "dim", role: "status" }, "\u5C55\u5F00\u67E5\u770B\u4ECA\u65E5\u8D44\u6E90\u53D8\u5316"), /* @__PURE__ */ React10.createElement("div", { id: "daily-resource-groups" }))), /* @__PURE__ */ React10.createElement(Panel, { title: "\u6D3B\u52A8\u7EDF\u8BA1", collapseId: "activity-stats-content", help: "\u6D3B\u52A8\u540D\u79F0\u53D6\u6E38\u620F\u5F53\u524D\u671F\u6570\u914D\u7F6E\u3002\u798F\u5229\u4E0E\u8FBE\u6807\u5956\u52B1\u5206\u522B\u6838\u5BF9\uFF1B\u201C\u5DF2\u8FBE\u6210\u5DF2\u9886\u201D\u4E0D\u8868\u793A\u6240\u6709\u6863\u4F4D\u90FD\u5DF2\u5B8C\u6210\uFF0C\u672A\u540C\u6B65\u4E0D\u4F1A\u8BB0\u4E3A\u5DF2\u9886\u53D6\u3002\u65F6\u95F4\u4F7F\u7528\u5317\u4EAC\u65F6\u95F4MM-DD\u3002" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "activity-stats-refresh", variant: "outline", size: "sm" }, "\u5237\u65B0\u7EDF\u8BA1"), /* @__PURE__ */ React10.createElement("span", { id: "activity-stats-status", className: "dim", role: "status" }, "\u8FDE\u63A5\u540E\u8BFB\u53D6")), /* @__PURE__ */ React10.createElement("div", { id: "activity-stats-table", className: "activity-statistics-scroll", "aria-label": "\u6D3B\u52A8\u7EDF\u8BA1\u8868\u683C", tabIndex: 0 })), /* @__PURE__ */ React10.createElement(Panel, { title: "\u6D3B\u52A8\u6392\u884C\u699C", collapseId: "activity-rank-content", help: "\u53EA\u8BFB\u67E5\u770B\u6E38\u620F\u8FD4\u56DE\u7684\u73A9\u5BB6\u6392\u884C\uFF0C\u4E0D\u9886\u53D6\u5956\u52B1\u6216\u53D1\u8D77\u6311\u6218\u3002\u6309\u9875\u7B7E\u5207\u6362\uFF0C\u672A\u5F00\u653E\u4E0E\u672A\u4E0A\u699C\u4F1A\u5355\u72EC\u8BF4\u660E\u3002" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "activity-rank-refresh", variant: "outline", size: "sm" }, "\u5237\u65B0\u6392\u884C"), /* @__PURE__ */ React10.createElement("span", { id: "activity-rank-status", className: "dim", role: "status" }, "\u8FDE\u63A5\u540E\u8BFB\u53D6")), /* @__PURE__ */ React10.createElement("div", { id: "activity-rank-tabs", className: "config-subtabs", role: "tablist", "aria-label": "\u6D3B\u52A8\u6392\u884C\u699C" }), /* @__PURE__ */ React10.createElement("div", { id: "activity-rank-panel", role: "tabpanel" }, /* @__PURE__ */ React10.createElement("p", { id: "activity-rank-mine", className: "dim" }), /* @__PURE__ */ React10.createElement("div", { id: "activity-rank-table", className: "activity-rank-table" })), /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "activity-rank-prev", variant: "outline", size: "sm", disabled: true }, "\u4E0A\u4E00\u9875"), /* @__PURE__ */ React10.createElement("span", { id: "activity-rank-page", className: "dim" }), /* @__PURE__ */ React10.createElement(Button, { id: "activity-rank-next", variant: "outline", size: "sm", disabled: true }, "\u4E0B\u4E00\u9875"))), /* @__PURE__ */ React10.createElement(Panel, { title: "\u4E16\u754C\u6982\u89C8", help: "\u70B9\u51FB\u57CE\u5E02\u67E5\u770B\u9A7B\u519B\u53CA\u57CE\u6218\u64CD\u4F5C\u3002\u79FB\u52A8\u4F4D\u7F6E\u6309\u5DF2\u540C\u6B65\u8D77\u7EC8\u70B9\u548C\u884C\u519B\u65F6\u95F4\u63A8\u7B97\u3002\u5730\u56FE\u5237\u65B0\u95F4\u9694\u53EF\u8BBE\u4E3A5\u2013300\u79D2\u3002", titleAfter: /* @__PURE__ */ React10.createElement("div", { className: "world-refresh-controls" }, /* @__PURE__ */ React10.createElement(Button, { id: "world-map-auto-refresh", size: "sm", variant: "outline", "aria-pressed": "true" }, "\u81EA\u52A8\u5237\u65B0\uFF1A\u5F00"), /* @__PURE__ */ React10.createElement("label", { className: "world-refresh-setting" }, "\u6BCF", /* @__PURE__ */ React10.createElement("input", { id: "world-map-refresh-seconds", "aria-label": "\u4E16\u754C\u6982\u89C8\u5237\u65B0\u79D2\u6570", type: "number", min: "5", max: "300", step: "1", defaultValue: "10" }), "\u79D2")) }, /* @__PURE__ */ React10.createElement("div", { id: "world-map-fleets", className: "fleet-summary", "aria-label": "\u6211\u7684\u8230\u961F" }), /* @__PURE__ */ React10.createElement("div", { className: "world-map-stats" }, /* @__PURE__ */ React10.createElement("div", { className: "bar world-map-disclosures" }, /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "ghost", "aria-expanded": false, "aria-controls": "world-map-battle-info" }, /* @__PURE__ */ React10.createElement(ChevronRight, { "aria-hidden": "true" }), "\u57CE\u6218\u4E0E\u8D27\u8F6E\u8BE6\u60C5"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "ghost", "aria-expanded": false, "aria-controls": "world-map-resources" }, /* @__PURE__ */ React10.createElement(ChevronRight, { "aria-hidden": "true" }), "\u6C7D\u6CB9\u7528\u91CF")), /* @__PURE__ */ React10.createElement("div", { id: "world-map-battle-info", hidden: true }, /* @__PURE__ */ React10.createElement("div", { id: "world-map-wars" }), /* @__PURE__ */ React10.createElement("div", { id: "world-map-treasures" })), /* @__PURE__ */ React10.createElement("div", { id: "world-map-resources", hidden: true })), /* @__PURE__ */ React10.createElement("div", { className: "bar world-map-toolbar" }, /* @__PURE__ */ React10.createElement(Button, { id: "world-map-refresh", variant: "outline", size: "sm" }, "\u5237\u65B0\u5730\u56FE"), /* @__PURE__ */ React10.createElement(Button, { id: "world-map-reset", variant: "outline", size: "sm" }, "\u5168\u56FE"), /* @__PURE__ */ React10.createElement("label", { htmlFor: "world-map-zoom" }, "\u7F29\u653E"), /* @__PURE__ */ React10.createElement("input", { id: "world-map-zoom", type: "range", min: "1", max: "8", step: "0.25", defaultValue: "1" }), /* @__PURE__ */ React10.createElement("span", { id: "world-map-time", role: "status" }, "\u5C1A\u672A\u8BFB\u53D6")), /* @__PURE__ */ React10.createElement("div", { className: "bar world-map-speed", role: "group", "aria-label": "\u57CE\u6218\u52A0\u901F" }, /* @__PURE__ */ React10.createElement("label", null, /* @__PURE__ */ React10.createElement(Switch, { "aria-label": "\u53BB\u7A0B\u52A0\u901F", "data-auto-task": "cityWar.dispatchSpeedUp", "data-map-setting": "", className: "p-0", disabled: true }), "\u53BB\u7A0B\u52A0\u901F"), /* @__PURE__ */ React10.createElement("label", null, /* @__PURE__ */ React10.createElement(Switch, { "aria-label": "\u56DE\u7A0B\u52A0\u901F", "data-auto-task": "cityWar.returnSpeedUp", "data-map-setting": "", className: "p-0", disabled: true }), "\u56DE\u7A0B\u52A0\u901F"), /* @__PURE__ */ React10.createElement("label", null, /* @__PURE__ */ React10.createElement(Switch, { "aria-label": "\u7EF4\u4FEE\u52A0\u901F", "data-auto-task": "cityWar.repairSpeedUp", "data-map-setting": "", className: "p-0", disabled: true }), "\u7EF4\u4FEE\u52A0\u901F")), /* @__PURE__ */ React10.createElement("div", { id: "world-map-layers", className: "bar" }), /* @__PURE__ */ React10.createElement("div", { className: "world-map-layout" }, /* @__PURE__ */ React10.createElement("div", { id: "world-map-scroll", className: "world-map-scroll" }, /* @__PURE__ */ React10.createElement("svg", { id: "world-map", role: "group", "aria-label": "\u4E16\u754C\u5730\u56FE" })), /* @__PURE__ */ React10.createElement("div", { id: "world-map-legend", className: "world-map-legend" }), /* @__PURE__ */ React10.createElement("div", { id: "world-map-state-legend", className: "world-map-state-legend" }), /* @__PURE__ */ React10.createElement("p", { className: "world-map-help" }, "\u62D6\u52A8\u5E73\u79FB \xB7 \u53CC\u6307\u7F29\u653E \xB7 Ctrl+\u6EDA\u8F6E\u7F29\u653E \xB7 \u70B9\u51FB\u70B9\u4F4D\u67E5\u770B\u8BE6\u60C5"), /* @__PURE__ */ React10.createElement("aside", { id: "world-map-detail", className: "world-map-detail", hidden: true })), /* @__PURE__ */ React10.createElement("p", { id: "world-map-notes", className: "dim" })), /* @__PURE__ */ React10.createElement(Panel, { title: "\u7845\u77FF\u6982\u89C8", titleAfter: /* @__PURE__ */ React10.createElement("div", { className: "chip-mine-controls" }, /* @__PURE__ */ React10.createElement(Button, { id: "chip-overview-refresh", size: "sm", variant: "outline" }, "\u5237\u65B0\u7845\u77FF"), /* @__PURE__ */ React10.createElement(Button, { id: "chip-overview-auto", size: "sm", variant: "outline", "aria-pressed": "true" }, "\u81EA\u52A8\u5237\u65B0\uFF1A\u5F00"), /* @__PURE__ */ React10.createElement("label", { className: "world-refresh-setting" }, "\u6BCF", /* @__PURE__ */ React10.createElement("input", { id: "chip-overview-seconds", "aria-label": "\u7845\u77FF\u5237\u65B0\u79D2\u6570", type: "number", min: "5", max: "300", step: "1", defaultValue: "30" }), "\u79D2")) }, /* @__PURE__ */ React10.createElement("p", { id: "chip-overview-status", className: "dim", role: "status" }, "\u5C1A\u672A\u8BFB\u53D6"), /* @__PURE__ */ React10.createElement("div", { id: "chip-overview-body" }))));
}
function activityHubPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement(React10.Fragment, null, /* @__PURE__ */ React10.createElement("div", { className: "activity-hub-toolbar" }, /* @__PURE__ */ React10.createElement("span", { className: "dim", id: "activity-hub-status", role: "status" }), /* @__PURE__ */ React10.createElement(Button, { id: "activity-hub-refresh", type: "button", size: "sm", variant: "outline", disabled: true }, /* @__PURE__ */ React10.createElement(RefreshCw, { "aria-hidden": "true" }), "\u5237\u65B0\u6D3B\u52A8")), /* @__PURE__ */ React10.createElement("div", { className: "activity-hub-workspace" }, /* @__PURE__ */ React10.createElement("nav", { id: "activity-hub-list", className: "activity-hub-directory", role: "tablist", "aria-label": "\u9009\u62E9\u6D3B\u52A8" }), /* @__PURE__ */ React10.createElement("section", { id: "activity-hub-detail", className: "activity-hub-detail-panel", role: "tabpanel", hidden: true }, /* @__PURE__ */ React10.createElement("div", { className: "activity-hub-detail-header" }, /* @__PURE__ */ React10.createElement("div", { className: "activity-hub-detail-heading" }, /* @__PURE__ */ React10.createElement("h2", { id: "activity-hub-title" }), /* @__PURE__ */ React10.createElement("span", { id: "activity-hub-phase", className: "activity-hub-phase" })), /* @__PURE__ */ React10.createElement("p", { id: "activity-hub-window", className: "activity-hub-window", hidden: true }), /* @__PURE__ */ React10.createElement("p", { id: "activity-hub-reward-end", className: "activity-hub-window", hidden: true }), /* @__PURE__ */ React10.createElement("p", { id: "activity-hub-state-note", className: "activity-hub-window", hidden: true }), /* @__PURE__ */ React10.createElement("p", { id: "activity-hub-progress", hidden: true }), /* @__PURE__ */ React10.createElement("dl", { id: "activity-hub-reward-status", className: "activity-hub-reward-status", hidden: true }), /* @__PURE__ */ React10.createElement("ul", { id: "activity-hub-child-status", className: "activity-hub-child-status", hidden: true })), /* @__PURE__ */ React10.createElement("div", { id: "activity-hub-actions", className: "activity-hub-actions" }), /* @__PURE__ */ React10.createElement("div", { id: "activity-hub-data", "aria-live": "polite" }), /* @__PURE__ */ React10.createElement("section", { id: "activity-hub-settings", className: "activity-hub-settings", "aria-labelledby": "activity-hub-settings-title" }, /* @__PURE__ */ React10.createElement("h3", { id: "activity-hub-settings-title" }, "\u6302\u673A\u8BBE\u7F6E"), /* @__PURE__ */ React10.createElement("div", { id: "activity-hub-fields" }), /* @__PURE__ */ React10.createElement("p", { id: "activity-hub-config-message", className: "dim", role: "status", hidden: true }), /* @__PURE__ */ React10.createElement("div", { className: "activity-hub-settings-footer" }, /* @__PURE__ */ React10.createElement("span", { id: "activity-hub-config-state", className: "dim", role: "status" }), /* @__PURE__ */ React10.createElement(Button, { id: "activity-hub-save", type: "button", size: "sm", "aria-label": "\u4FDD\u5B58\u672C\u6D3B\u52A8\u8BBE\u7F6E", disabled: true }, "\u4FDD\u5B58"))))), /* @__PURE__ */ React10.createElement("details", { id: "activity-history", className: "menu-activity-phase" }, /* @__PURE__ */ React10.createElement("summary", null, "\u5DF2\u7ED3\u675F\u671F\u6B21"), /* @__PURE__ */ React10.createElement("div", { id: "activity-history-list", "aria-live": "polite" }))));
}
function manualPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement("div", { className: "grid gap-2" }, /* @__PURE__ */ React10.createElement(Panel, { title: "\u57FA\u5730\u4E00\u89C8", help: "\u5237\u65B0\u8BFB\u53D6\u57FA\u5730\u72B6\u6001\u3002\u5C55\u5F00\u6392\u4EA7\u9884\u89C8\u53EF\u8BA1\u7B97\u5F53\u524D\u8BA1\u5212\u3002", titleAfter: /* @__PURE__ */ React10.createElement(Button, { id: "world-plan", type: "button", size: "sm", variant: "outline" }, "\u5237\u65B0\u6570\u636E") }, /* @__PURE__ */ React10.createElement("div", { id: "world-view", role: "status" }), /* @__PURE__ */ React10.createElement("details", { id: "production-preview", className: "production-preview" }, /* @__PURE__ */ React10.createElement("summary", null, "\u6392\u4EA7\u9884\u89C8", /* @__PURE__ */ React10.createElement("span", { id: "production-day-summary", className: "dim production-preview-summary" })), /* @__PURE__ */ React10.createElement("div", { className: "bar production-preview-toolbar" }, /* @__PURE__ */ React10.createElement("div", { className: "bar segmented-tabs", role: "tablist", "aria-label": "\u6392\u4EA7\u89C6\u56FE" }, /* @__PURE__ */ React10.createElement(Button, { id: "production-tab-day", type: "button", size: "sm", variant: "outline", role: "tab", "aria-selected": "true", "aria-controls": "production-panel-day" }, "24 \u5C0F\u65F6\u6392\u4EA7"), /* @__PURE__ */ React10.createElement(Button, { id: "production-tab-joint", type: "button", size: "sm", variant: "outline", role: "tab", tabIndex: -1, "aria-selected": "false", "aria-controls": "production-panel-joint" }, "\u672C\u8F6E\u8BA1\u5212")), /* @__PURE__ */ React10.createElement(Button, { id: "production-preview-run", type: "button", variant: "outline", size: "sm" }, "\u5237\u65B0"), /* @__PURE__ */ React10.createElement("span", { id: "production-preview-state", className: "dim", role: "status" })), /* @__PURE__ */ React10.createElement("div", { id: "production-panel-day", role: "tabpanel", "aria-labelledby": "production-tab-day" }, /* @__PURE__ */ React10.createElement("select", { id: "production-day-picker", className: "config-select", "aria-label": "\u9009\u62E9\u6392\u4EA7\u5DE5\u5382", disabled: true }), /* @__PURE__ */ React10.createElement("div", { id: "production-day-result" })), /* @__PURE__ */ React10.createElement("div", { id: "production-panel-joint", role: "tabpanel", "aria-labelledby": "production-tab-joint", hidden: true }, /* @__PURE__ */ React10.createElement("div", { id: "production-preview-result" }))), /* @__PURE__ */ React10.createElement("div", { id: "world-factories" })), /* @__PURE__ */ React10.createElement(Panel, { title: "\u8D44\u6E90\u7530", help: "\u6709\u7A7A\u4F4D\u5148\u8865\u5360\uFF0C\u540D\u989D\u5DF2\u6EE1\u65F6\u5148\u653E\u5F03\u5F85\u66FF\u6362\u7684\u65E7\u7530\u3002\u786E\u8BA4\u540E\u6309\u987A\u5E8F\u6267\u884C\u6574\u4EFD\u65B9\u6848\uFF0C\u9047\u5230\u672A\u786E\u8BA4\u7ED3\u679C\u6216\u65B9\u6848\u53D8\u5316\u65F6\u6682\u505C\u3002" }, /* @__PURE__ */ React10.createElement("div", { id: "world-fields" }), /* @__PURE__ */ React10.createElement("div", { className: "bar resource-field-upgrade-actions" }, /* @__PURE__ */ React10.createElement(Button, { id: "resource-field-upgrade-refresh", variant: "outline", size: "sm", disabled: true }, "\u5237\u65B0\u65B9\u6848"), /* @__PURE__ */ React10.createElement(Button, { id: "resource-field-upgrade-run", variant: "default", size: "sm", disabled: true }, "\u6267\u884C\u5168\u90E8\u65B9\u6848")), /* @__PURE__ */ React10.createElement("div", { id: "resource-field-upgrade-plan", role: "region", "aria-label": "\u8D44\u6E90\u7530\u66F4\u65B0\u65B9\u6848" }))));
}
function inventoryPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement("div", { className: "grid gap-2" }, /* @__PURE__ */ React10.createElement(Panel, { title: "\u4ED3\u5E93" }, /* @__PURE__ */ React10.createElement("nav", { id: "inventory-sections", className: "config-subtabs segmented-tabs", role: "tablist", "aria-label": "\u4ED3\u5E93\u7C7B\u578B" }, /* @__PURE__ */ React10.createElement("button", { type: "button", id: "inventory-kind-materials", role: "tab", "aria-selected": "true", "aria-controls": "inventory-materials", "data-gear-kind": "materials" }, "\u6750\u6599"), /* @__PURE__ */ React10.createElement("button", { type: "button", id: "inventory-kind-equipment", role: "tab", "aria-selected": "false", "aria-controls": "gear-warehouse-panel", "data-gear-kind": "equipment", tabIndex: -1 }, "\u88C5\u5907"), /* @__PURE__ */ React10.createElement("button", { type: "button", id: "inventory-kind-badge", role: "tab", "aria-selected": "false", "aria-controls": "gear-warehouse-panel", "data-gear-kind": "badge", tabIndex: -1 }, "\u5FBD\u7AE0")), /* @__PURE__ */ React10.createElement("section", { id: "inventory-materials", role: "tabpanel", "aria-labelledby": "inventory-kind-materials" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "inventory-refresh", variant: "outline" }, "\u5237\u65B0\u5E93\u5B58"), /* @__PURE__ */ React10.createElement("span", { id: "inventory-status", className: "dim", role: "status" }, "\u5C1A\u672A\u8BFB\u53D6")), /* @__PURE__ */ React10.createElement("div", { className: "bar inventory-search" }, /* @__PURE__ */ React10.createElement("label", { htmlFor: "inventory-query" }, "\u8D44\u6E90\u540D\u79F0"), /* @__PURE__ */ React10.createElement(Input, { id: "inventory-query", type: "search", placeholder: "\u641C\u7D22\u8D44\u6E90\u540D\u79F0" }), /* @__PURE__ */ React10.createElement("span", { id: "inventory-match-count", className: "dim" })), /* @__PURE__ */ React10.createElement("details", { id: "world-stock-panel" }, /* @__PURE__ */ React10.createElement("summary", null, "\u5C55\u5F00\u5206\u7C7B\u5E93\u5B58"), /* @__PURE__ */ React10.createElement("nav", { id: "inventory-categories", className: "config-subtabs segmented-tabs inventory-categories", role: "tablist", "aria-label": "\u5E93\u5B58\u5206\u7C7B" }), /* @__PURE__ */ React10.createElement("div", { id: "world-stock", role: "tabpanel", "aria-label": "\u5E93\u5B58\u7269\u54C1" }))), /* @__PURE__ */ React10.createElement("section", { id: "gear-warehouse-panel", role: "tabpanel", "aria-labelledby": "inventory-kind-equipment", hidden: true }, /* @__PURE__ */ React10.createElement("details", { id: "warehouse-forge", hidden: true }, /* @__PURE__ */ React10.createElement("summary", null, "\u88C5\u5907\u5382"), /* @__PURE__ */ React10.createElement("div", { id: "warehouse-forge-queues" })), /* @__PURE__ */ React10.createElement("div", { className: "bar inventory-search gear-search" }, /* @__PURE__ */ React10.createElement(Input, { id: "gear-search", type: "search", "aria-label": "\u641C\u7D22\u7269\u54C1\u6216\u82F1\u96C4", placeholder: "\u641C\u7D22\u7269\u54C1\u6216\u82F1\u96C4" }), /* @__PURE__ */ React10.createElement("select", { id: "gear-sort", "aria-label": "\u7269\u54C1\u6392\u5E8F" }, /* @__PURE__ */ React10.createElement("option", { value: "firstSeen" }, "\u9996\u6B21\u53D1\u73B0"), /* @__PURE__ */ React10.createElement("option", { value: "quality" }, "\u54C1\u8D28"), /* @__PURE__ */ React10.createElement("option", { value: "star" }, "\u661F\u7EA7"), /* @__PURE__ */ React10.createElement("option", { value: "rank" }, "\u8BC4\u7EA7"), /* @__PURE__ */ React10.createElement("option", { value: "level" }, "\u7B49\u7EA7")), /* @__PURE__ */ React10.createElement(Button, { id: "gear-refresh", variant: "outline", size: "sm" }, "\u5237\u65B0")), /* @__PURE__ */ React10.createElement("details", { id: "gear-filter-panel" }, /* @__PURE__ */ React10.createElement("summary", null, "\u7B5B\u9009"), /* @__PURE__ */ React10.createElement("div", { id: "gear-filters", className: "gear-filter-grid" })), /* @__PURE__ */ React10.createElement("p", { id: "gear-status", className: "dim", role: "status" }), /* @__PURE__ */ React10.createElement("div", { id: "gear-run-panel", className: "bar", hidden: true }, /* @__PURE__ */ React10.createElement("span", { id: "gear-run-status", role: "status" }), /* @__PURE__ */ React10.createElement(Button, { id: "gear-stop", variant: "outline", size: "sm" }, "\u505C\u6B62\u6D17\u70BC")), /* @__PURE__ */ React10.createElement("div", { id: "gear-results" }), /* @__PURE__ */ React10.createElement("div", { id: "gear-pages", className: "bar" })))));
}
function heroesPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement("div", { className: "grid gap-2" }, /* @__PURE__ */ React10.createElement(Card, null, /* @__PURE__ */ React10.createElement(CardHeader, { className: "flex items-center justify-between hero-panel-header" }, /* @__PURE__ */ React10.createElement(CardTitle, { className: "whitespace-nowrap" }, "\u9635\u5BB9")), /* @__PURE__ */ React10.createElement(CardContent, { className: "lineup-panel-content" }, /* @__PURE__ */ React10.createElement("div", { className: "lineup-source-toolbar" }, /* @__PURE__ */ React10.createElement("div", { className: "config-subtabs segmented-tabs", role: "group", "aria-label": "\u9635\u5BB9\u6765\u6E90" }, /* @__PURE__ */ React10.createElement("button", { type: "button", id: "lineup-game-tab", "aria-pressed": "false", "aria-controls": "lineup-game-panel" }, "\u6E38\u620F\u9635\u5BB9"), /* @__PURE__ */ React10.createElement("button", { type: "button", id: "lineup-preset-tab", "aria-pressed": "true", "aria-current": "page", "aria-controls": "lineup-preset-panel" }, "\u6211\u7684\u9884\u8BBE")), /* @__PURE__ */ React10.createElement("div", { className: "hero-panel-actions", role: "group", "aria-label": "\u9884\u8BBE\u9635\u5BB9\u64CD\u4F5C", id: "lineup-preset-actions" }, /* @__PURE__ */ React10.createElement(Button, { id: "lineup-new", size: "sm", disabled: true }, "\u65B0\u5EFA\u9635\u5BB9"), /* @__PURE__ */ React10.createElement(Button, { id: "lineup-recommend", size: "sm", variant: "outline", disabled: true }, "\u63A8\u8350\u9635\u5BB9"), /* @__PURE__ */ React10.createElement(Button, { id: "lineup-refresh", size: "sm", variant: "outline" }, "\u5237\u65B0")), /* @__PURE__ */ React10.createElement(Button, { id: "lineup-game-refresh", type: "button", size: "sm", variant: "outline", hidden: true }, "\u5237\u65B0")), /* @__PURE__ */ React10.createElement("p", { id: "lineup-status", className: "dim", role: "status" }), /* @__PURE__ */ React10.createElement("div", { id: "lineup-recovery" }), /* @__PURE__ */ React10.createElement("section", { id: "lineup-game-panel", "aria-label": "\u6E38\u620F\u9635\u5BB9", hidden: true }, /* @__PURE__ */ React10.createElement("p", { id: "lineup-game-status", className: "dim", role: "status" }), /* @__PURE__ */ React10.createElement("div", { id: "lineup-game-view" })), /* @__PURE__ */ React10.createElement("div", { id: "lineup-preset-panel" }, /* @__PURE__ */ React10.createElement("div", { id: "lineup-list" }), /* @__PURE__ */ React10.createElement("details", { id: "league-order-panel" }, /* @__PURE__ */ React10.createElement("summary", null, "\u79EF\u5206\u8D5B\u51FA\u6218\u987A\u5E8F"), /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "league-order-read", size: "sm", variant: "outline" }, "\u8BFB\u53D6\u961F\u5E8F"), /* @__PURE__ */ React10.createElement("span", { id: "league-order-status", className: "dim", role: "status" })), /* @__PURE__ */ React10.createElement("div", { id: "league-order-list" }))), /* @__PURE__ */ React10.createElement("dialog", { id: "lineup-dialog", "aria-labelledby": "lineup-editor-title" }, /* @__PURE__ */ React10.createElement("form", { id: "lineup-form" })))), /* @__PURE__ */ React10.createElement(Panel, { title: "\u82F1\u96C4\u517B\u6210", help: "\u5347\u7EA7\u3001\u5347\u661F\u3001\u5347\u6280\u80FD\u7684\u6761\u4EF6\u53D6\u81EA\u6E38\u620F\u5BA2\u6237\u7AEF\u7684\u7EA2\u70B9\u903B\u8F91\uFF1B\u6267\u884C\u524D\u4F1A\u5148\u7B97\u4E00\u904D\u8BA1\u5212\u3002", titleAfter: /* @__PURE__ */ React10.createElement("div", { className: "hero-panel-actions", role: "group", "aria-label": "\u82F1\u96C4\u517B\u6210\u64CD\u4F5C" }, /* @__PURE__ */ React10.createElement(Button, { id: "hero-plan", size: "sm", variant: "outline" }, "\u8BA1\u7B97\u8BA1\u5212"), /* @__PURE__ */ React10.createElement(Button, { id: "hero-run", size: "sm", variant: "default" }, "\u6267\u884C\u517B\u6210"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-heroes" }, "\u914D\u7F6E\u82F1\u96C4\u517B\u6210")) }, /* @__PURE__ */ React10.createElement("pre", { id: "hero-view" }, "\u5C1A\u672A\u8BA1\u7B97"), /* @__PURE__ */ React10.createElement("div", { id: "hero-table" })), /* @__PURE__ */ React10.createElement(Panel, { title: "\u82F1\u96C4\u4EFB\u547D", help: "\u6309\u6E38\u620F\u5185\u7684\u804C\u4F4D\u4F18\u5148\u987A\u5E8F\u81EA\u52A8\u5206\u914D\u82F1\u96C4\uFF0C\u5DF2\u6709\u4EFB\u547D\u53EF\u80FD\u8C03\u6574\u3002" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement("label", { htmlFor: "appointments-enabled" }, "\u5E38\u9A7B\u81EA\u52A8\u59D4\u4EFB"), /* @__PURE__ */ React10.createElement(Switch, { id: "appointments-enabled", className: "p-0", disabled: true }), /* @__PURE__ */ React10.createElement("span", { id: "appointments-state", className: "dim", role: "status" }, "\u5C1A\u672A\u8F7D\u5165")), /* @__PURE__ */ React10.createElement("details", { className: "appointments-settings" }, /* @__PURE__ */ React10.createElement("summary", { id: "appointments-priority-title" }, "\u59D4\u4EFB\u4F18\u5148\u7EA7"), /* @__PURE__ */ React10.createElement("p", { id: "appointments-help", className: "dim" }, "\u62D6\u52A8\u624B\u67C4\u6216\u4E0A\u4E0B\u79FB\u52A8\uFF0C\u4FEE\u6539\u540E\u81EA\u52A8\u4FDD\u5B58\u3002\u6D3B\u52A8\u59D4\u4EFB\u63A5\u7BA1\u671F\u95F4\u5E38\u9A7B\u59D4\u4EFB\u8BA9\u4F4D\u3002"), /* @__PURE__ */ React10.createElement("ol", { id: "appointments-priorities", className: "appointments-priorities", "aria-labelledby": "appointments-priority-title", "aria-describedby": "appointments-help" }), /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "appointments-retry", variant: "outline", size: "sm", hidden: true }, "\u91CD\u8BD5\u4FDD\u5B58"), /* @__PURE__ */ React10.createElement(Button, { id: "appointments-reload", variant: "outline", size: "sm", hidden: true }, "\u91CD\u65B0\u8F7D\u5165"), /* @__PURE__ */ React10.createElement("span", { id: "appointments-feedback", className: "sr-only", "aria-live": "polite" }))), /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "appoint-view", variant: "outline" }, "\u67E5\u770B\u804C\u4F4D"), /* @__PURE__ */ React10.createElement(Button, { id: "appoint-run", variant: "default" }, "\u4E00\u952E\u4EFB\u547D"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-appoint-activity" }, "\u914D\u7F6E\u6D3B\u52A8\u59D4\u4EFB")), /* @__PURE__ */ React10.createElement("div", { id: "appoint-table", className: "dim" }, "\u5C1A\u672A\u67E5\u770B\u804C\u4F4D")), /* @__PURE__ */ React10.createElement(Panel, { title: "\u82F1\u96C4\u8BE6\u7EC6", titleAfter: /* @__PURE__ */ React10.createElement("div", { className: "hero-panel-actions" }, /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-hero-extra" }, "\u914D\u7F6E\u82F1\u96C4\u4E13\u9879\u517B\u6210")) }, /* @__PURE__ */ React10.createElement("div", { id: "equipment-view", className: "progression-view", "aria-live": "polite" })), /* @__PURE__ */ React10.createElement(Panel, { title: "\u6D77\u517D\u6218\u5907\u5BA4", titleAfter: /* @__PURE__ */ React10.createElement(Button, { id: "pet-reroll-refresh", size: "sm", variant: "outline" }, "\u5237\u65B0\u6218\u5907\u5BA4") }, /* @__PURE__ */ React10.createElement("p", { id: "pet-reroll-status", className: "dim", role: "status" }, "\u7B49\u5F85\u8BFB\u53D6\u6218\u5907\u5BA4"), /* @__PURE__ */ React10.createElement("div", { id: "pet-reroll-run-panel", className: "bar", hidden: true }, /* @__PURE__ */ React10.createElement("span", { id: "pet-reroll-run-status", className: "dim", role: "status" }), /* @__PURE__ */ React10.createElement(Button, { id: "pet-reroll-stop", size: "sm", variant: "outline", hidden: true }, "\u505C\u6B62\u6D17\u70BC")), /* @__PURE__ */ React10.createElement("div", { id: "pet-reroll-results", role: "group", "aria-label": "\u6D77\u517D\u6218\u5907\u5BA4\u4F4D\u7F6E" }))));
}
function homelandPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement(Card, null, /* @__PURE__ */ React10.createElement(CardHeader, null, /* @__PURE__ */ React10.createElement("div", { className: "bar", role: "group", "aria-label": "\u5BB6\u56ED\u5165\u53E3" }, /* @__PURE__ */ React10.createElement(CardTitle, { id: "homeland-title" }, "\u5BB6\u56ED"), /* @__PURE__ */ React10.createElement(Button, { id: "homeland-refresh", size: "xs", variant: "outline" }, /* @__PURE__ */ React10.createElement(RefreshCw, { "aria-hidden": "true" }), "\u5237\u65B0\u5BB6\u56ED"), /* @__PURE__ */ React10.createElement(Button, { id: "homeland-buy-stamina", type: "button", size: "xs", variant: "outline", disabled: true }, "\u94BB\u77F3\u8D2D\u4E70\u4F53\u529B"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "xs", variant: "outline", "data-menu-route": "#config-group-homeland" }, "\u6302\u673A\u8BBE\u7F6E"))), /* @__PURE__ */ React10.createElement(CardContent, null, /* @__PURE__ */ React10.createElement("p", { id: "homeland-status", className: "dim", role: "status" }, "\u5C1A\u672A\u8BFB\u53D6\u5BB6\u56ED"), /* @__PURE__ */ React10.createElement("div", { id: "homeland-content" }), /* @__PURE__ */ React10.createElement("template", { id: "homeland-action-template" }, /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "xs", variant: "outline" })))));
}
function dailiesPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement("div", { className: "grid gap-2" }, /* @__PURE__ */ React10.createElement(Panel, { title: "\u6BCF\u65E5\u4EFB\u52A1", help: "\u5148\u201C\u63A2\u6D4B\u201D\u67E5\u770B\u5F53\u524D\u80FD\u505A\u54EA\u4E9B\u4EFB\u52A1\u53CA\u4E0D\u80FD\u6267\u884C\u7684\u539F\u56E0\u3002\u6298\u6263\u8D2D\u4E70\u5728\u5546\u5E97\u5904\u7406\u3002\u65E5\u5E38\u82B1\u94BB\u77F3\u9700\u52FE\u9009\u6388\u6743\u3002" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "dailies-plan", variant: "outline" }, "\u63A2\u6D4B"), /* @__PURE__ */ React10.createElement(Button, { id: "dailies-run", variant: "default" }, "\u4E00\u952E\u5B8C\u6210"), /* @__PURE__ */ React10.createElement(Option, { id: "dailies-paid", label: "\u5141\u8BB8\u82B1\u94BB\u77F3\uFF08\u9ED8\u8BA4\u5173\u95ED\uFF09" }), /* @__PURE__ */ React10.createElement("span", { id: "dailies-hint", className: "warn" })), /* @__PURE__ */ React10.createElement("div", { id: "dailies-table" })), /* @__PURE__ */ React10.createElement(Panel, { title: "\u5546\u5E97", collapseId: "shops-catalog-content" }, /* @__PURE__ */ React10.createElement("nav", { id: "shop-catalog-tabs", className: "config-subtabs segmented-tabs", role: "tablist", "aria-label": "\u5546\u5E97\u5206\u7C7B" }, shopCatalog.map(({ id, name }, index) => /* @__PURE__ */ React10.createElement("button", { key: id, type: "button", "data-shop-catalog": id, role: "tab", "aria-selected": index === 0 }, name))), /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "shop-catalog-read", size: "sm", variant: "outline" }, "\u8BFB\u53D6\u5546\u54C1"), /* @__PURE__ */ React10.createElement(Button, { id: "shop-catalog-settings", size: "sm", variant: "outline", "data-menu-route": "#config-group-discount-shop" }, "\u626B\u8D27\u89C4\u5219"), /* @__PURE__ */ React10.createElement("span", { id: "shop-catalog-summary", className: "dim", "aria-live": "polite" }), /* @__PURE__ */ React10.createElement("span", { id: "shop-catalog-status", className: "dim", role: "status" })), /* @__PURE__ */ React10.createElement("div", { id: "shop-catalog-results", "aria-live": "polite" })), /* @__PURE__ */ React10.createElement(Panel, { title: "\u5C45\u6C11\u8BA2\u5355" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "resident-orders-refresh", variant: "outline" }, "\u5237\u65B0\u8BA2\u5355")), /* @__PURE__ */ React10.createElement("div", { id: "world-orders", "aria-live": "polite" }, "\u7B49\u5F85\u540C\u6B65")), /* @__PURE__ */ React10.createElement(Panel, { title: "\u4E0D\u5DEE\u94B1\u5546\u4EBA" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "activities-refresh", variant: "outline" }, "\u5237\u65B0\u6750\u6599\u9700\u6C42"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-week-merchant" }, "\u914D\u7F6E\u4E0D\u5DEE\u94B1\u5546\u4EBA"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#activity-hub" }, "\u6D3B\u52A8\u76EE\u5F55")), /* @__PURE__ */ React10.createElement("div", { id: "activities-order", "aria-live": "polite" }, "\u7B49\u5F85\u540C\u6B65"))));
}
function accountPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement("div", { className: "grid gap-2" }, /* @__PURE__ */ React10.createElement("dialog", { id: "account-add-dialog", "aria-labelledby": "login-channel-title" }, /* @__PURE__ */ React10.createElement(Card, { className: "login-wizard-card" }, /* @__PURE__ */ React10.createElement(CardHeader, { className: "login-channel-header" }, /* @__PURE__ */ React10.createElement(CardTitle, { id: "login-channel-title", role: "heading", "aria-level": 3, tabIndex: -1 }, "\u6DFB\u52A0\u8D26\u53F7"), /* @__PURE__ */ React10.createElement(Button, { id: "login-wizard-close", type: "button", variant: "outline", size: "sm", "aria-label": "\u5173\u95ED\u6DFB\u52A0\u8D26\u53F7" }, "\u5173\u95ED")), /* @__PURE__ */ React10.createElement(CardContent, { id: "login-channel-body", className: "login-channel-body" }, /* @__PURE__ */ React10.createElement("div", { id: "login-channel-choices", className: "login-channel-choices", role: "group", "aria-label": "\u9009\u62E9\u767B\u5F55\u6E20\u9053" }, /* @__PURE__ */ React10.createElement(Button, { type: "button", variant: "outline", className: "login-channel-choice", "data-login-channel": "wechat", "aria-label": "\u5FAE\u4FE1\u5C0F\u6E38\u620F\u767B\u5F55", "aria-describedby": "login-wechat-choice-help" }, /* @__PURE__ */ React10.createElement(MessageCircle, { "aria-hidden": "true" }), /* @__PURE__ */ React10.createElement("span", null, /* @__PURE__ */ React10.createElement("strong", null, "\u5FAE\u4FE1\u5C0F\u6E38\u620F"), /* @__PURE__ */ React10.createElement("small", { id: "login-wechat-choice-help" }, "\u626B\u7801\u540E\u9009\u533A\u670D\u89D2\u8272"))), /* @__PURE__ */ React10.createElement(Button, { type: "button", variant: "outline", className: "login-channel-choice", "data-login-channel": "douyin", "aria-label": "\u6296\u97F3\u5C0F\u6E38\u620F\u767B\u5F55", "aria-describedby": "login-douyin-choice-help" }, /* @__PURE__ */ React10.createElement(Music2, { "aria-hidden": "true" }), /* @__PURE__ */ React10.createElement("span", null, /* @__PURE__ */ React10.createElement("strong", null, "\u6296\u97F3\u5C0F\u6E38\u620F"), /* @__PURE__ */ React10.createElement("small", { id: "login-douyin-choice-help" }, "\u626B\u7801\u540E\u9009\u533A\u670D\u89D2\u8272"))), /* @__PURE__ */ React10.createElement(Button, { type: "button", variant: "outline", className: "login-channel-choice", "data-login-channel": "alipay", "aria-label": "\u652F\u4ED8\u5B9D\u626B\u7801\u767B\u5F55", "aria-describedby": "login-alipay-choice-help" }, /* @__PURE__ */ React10.createElement(QrCode, { "aria-hidden": "true" }), /* @__PURE__ */ React10.createElement("span", null, /* @__PURE__ */ React10.createElement("strong", null, "\u652F\u4ED8\u5B9D"), /* @__PURE__ */ React10.createElement("small", { id: "login-alipay-choice-help" }, "\u626B\u7801\u540E\u9009\u533A\u670D\u89D2\u8272"))), /* @__PURE__ */ React10.createElement(Button, { type: "button", variant: "outline", className: "login-channel-choice", "data-login-channel": "phone", "aria-label": "\u624B\u673A\u53F7\uFF0F\u8D26\u53F7\u767B\u5F55", "aria-describedby": "login-phone-choice-help" }, /* @__PURE__ */ React10.createElement(Smartphone, { "aria-hidden": "true" }), /* @__PURE__ */ React10.createElement("span", null, /* @__PURE__ */ React10.createElement("strong", null, "\u76CA\u4E16\u754C APP"), /* @__PURE__ */ React10.createElement("small", { id: "login-phone-choice-help" }, "\u5BC6\u7801\u6216\u77ED\u4FE1\u9A8C\u8BC1\u7801")))), /* @__PURE__ */ React10.createElement("div", { id: "login-channel-step", hidden: true }, /* @__PURE__ */ React10.createElement("div", { id: "login-wechat", className: "login-scan-view", hidden: true }, /* @__PURE__ */ React10.createElement("p", { className: "dim", id: "wechat-hint", role: "status" }, "\u7528\u624B\u673A\u5FAE\u4FE1\u6388\u6743\u540E\u9009\u62E9\u533A\u670D\u89D2\u8272\u3002"), /* @__PURE__ */ React10.createElement("img", { id: "wechat-qr", className: "alipay-qr", alt: "\u5FAE\u4FE1\u626B\u7801\u767B\u5F55\u4E8C\u7EF4\u7801", width: "224", height: "224", hidden: true }), /* @__PURE__ */ React10.createElement("div", { id: "wechat-roles", hidden: true }, /* @__PURE__ */ React10.createElement("div", { id: "wechat-role", className: "config-option-list", role: "group", "aria-label": "\u5FAE\u4FE1\u533A\u670D\u89D2\u8272" })), /* @__PURE__ */ React10.createElement("div", { className: "bar login-action-row login-scan-controls" }, /* @__PURE__ */ React10.createElement(Button, { id: "wechat-start", type: "button" }, "\u751F\u6210\u4E8C\u7EF4\u7801"), /* @__PURE__ */ React10.createElement(Button, { id: "wechat-cancel", type: "button", variant: "outline", hidden: true }, "\u53D6\u6D88\u626B\u7801")), /* @__PURE__ */ React10.createElement("div", { className: "bar login-action-row login-role-actions", id: "wechat-actions", hidden: true }, /* @__PURE__ */ React10.createElement(Button, { id: "wechat-save", type: "button", disabled: true }, "\u4FDD\u5B58\u6240\u9009\u89D2\u8272"), /* @__PURE__ */ React10.createElement(Button, { id: "wechat-retry", type: "button", variant: "outline", hidden: true }, "\u91CD\u65B0\u8BFB\u53D6\u89D2\u8272"))), /* @__PURE__ */ React10.createElement("div", { id: "login-douyin", className: "login-scan-view", hidden: true }, /* @__PURE__ */ React10.createElement("p", { className: "dim", id: "douyin-hint", role: "status" }, "\u4F7F\u7528\u5BF9\u5E94\u7684\u6296\u97F3\u8D26\u53F7\u626B\u7801\uFF0C\u8BFB\u53D6\u89D2\u8272\u53EF\u80FD\u4F7F\u540C\u8D26\u53F7\u7684\u6E38\u620F\u5BA2\u6237\u7AEF\u4E0B\u7EBF\u3002"), /* @__PURE__ */ React10.createElement("img", { id: "douyin-qr", className: "alipay-qr", alt: "\u6296\u97F3\u626B\u7801\u767B\u5F55\u4E8C\u7EF4\u7801", width: "224", height: "224", hidden: true }), /* @__PURE__ */ React10.createElement("div", { id: "douyin-roles", hidden: true }, /* @__PURE__ */ React10.createElement("div", { id: "douyin-role", className: "config-option-list", role: "group", "aria-label": "\u6296\u97F3\u533A\u670D\u89D2\u8272" })), /* @__PURE__ */ React10.createElement("div", { className: "bar login-action-row login-scan-controls" }, /* @__PURE__ */ React10.createElement(Button, { id: "douyin-start", type: "button" }, "\u751F\u6210\u4E8C\u7EF4\u7801"), /* @__PURE__ */ React10.createElement(Button, { id: "douyin-cancel", type: "button", variant: "outline", hidden: true }, "\u53D6\u6D88\u626B\u7801")), /* @__PURE__ */ React10.createElement("div", { id: "douyin-browser-verification", className: "bar login-action-row", hidden: true }, /* @__PURE__ */ React10.createElement(Button, { id: "douyin-open-verification", type: "button", variant: "outline", "aria-describedby": "douyin-open-verification-help" }, "\u6253\u5F00\u9A8C\u8BC1\u7A97\u53E3"), /* @__PURE__ */ React10.createElement("span", { id: "douyin-open-verification-help", className: "dim" }, "\u5C06\u5728\u6296\u97F3\u7F51\u9875\u91CD\u65B0\u751F\u6210\u4E8C\u7EF4\u7801\u3002")), /* @__PURE__ */ React10.createElement("div", { className: "bar login-action-row login-role-actions", id: "douyin-actions", hidden: true }, /* @__PURE__ */ React10.createElement(Button, { id: "douyin-save", type: "button", disabled: true }, "\u4FDD\u5B58\u6240\u9009\u89D2\u8272"), /* @__PURE__ */ React10.createElement(Button, { id: "douyin-retry", type: "button", variant: "outline", hidden: true }, "\u91CD\u65B0\u8BFB\u53D6\u89D2\u8272"))), /* @__PURE__ */ React10.createElement("div", { id: "login-alipay", className: "login-scan-view", hidden: true }, /* @__PURE__ */ React10.createElement("p", { className: "dim", id: "alipay-hint", role: "status" }, "\u626B\u7801\u540E\u9009\u62E9\u8981\u4FDD\u5B58\u7684\u533A\u670D\u89D2\u8272\u3002"), /* @__PURE__ */ React10.createElement("img", { id: "alipay-qr", className: "alipay-qr", alt: "\u652F\u4ED8\u5B9D\u626B\u7801\u767B\u5F55\u4E8C\u7EF4\u7801", width: "224", height: "224", hidden: true }), /* @__PURE__ */ React10.createElement("div", { id: "alipay-devices", hidden: true }, /* @__PURE__ */ React10.createElement("div", { id: "alipay-device-list", className: "config-option-list", role: "group", "aria-label": "\u652F\u4ED8\u5B9D\u65E7\u767B\u5F55\u8BBE\u5907" }), /* @__PURE__ */ React10.createElement("p", { className: "dim" }, "\u6240\u9009\u8BBE\u5907\u5C06\u9000\u51FA\u7535\u8111\u7F51\u9875\u7AEF\uFF0C\u5F53\u524D\u626B\u7801\u4F1A\u7EE7\u7EED\u767B\u5F55\u3002"), /* @__PURE__ */ React10.createElement("div", { className: "bar login-action-row" }, /* @__PURE__ */ React10.createElement(Button, { id: "alipay-remove-devices", type: "button", disabled: true }, "\u786E\u8BA4\u79FB\u9664\u5E76\u767B\u5F55"))), /* @__PURE__ */ React10.createElement("div", { id: "alipay-roles", hidden: true }, /* @__PURE__ */ React10.createElement("div", { id: "alipay-role", className: "config-option-list", role: "group", "aria-label": "\u652F\u4ED8\u5B9D\u533A\u670D\u89D2\u8272" })), /* @__PURE__ */ React10.createElement("div", { className: "bar login-action-row login-scan-controls" }, /* @__PURE__ */ React10.createElement(Button, { id: "alipay-start", type: "button" }, "\u751F\u6210\u4E8C\u7EF4\u7801"), /* @__PURE__ */ React10.createElement(Button, { id: "alipay-cancel", type: "button", variant: "outline", hidden: true }, "\u53D6\u6D88\u626B\u7801")), /* @__PURE__ */ React10.createElement("div", { className: "bar login-action-row login-role-actions", id: "alipay-actions", hidden: true }, /* @__PURE__ */ React10.createElement(Button, { id: "alipay-save", type: "button", disabled: true }, "\u4FDD\u5B58\u6240\u9009\u89D2\u8272"), /* @__PURE__ */ React10.createElement(Button, { id: "alipay-retry", type: "button", variant: "outline", hidden: true }, "\u91CD\u65B0\u8BFB\u53D6\u89D2\u8272"))), /* @__PURE__ */ React10.createElement("div", { id: "login-phone", hidden: true }, /* @__PURE__ */ React10.createElement("div", { className: "bar login-phone-account" }, /* @__PURE__ */ React10.createElement("label", { htmlFor: "phone-account" }, "\u624B\u673A\u53F7\u6216\u8D26\u53F7"), /* @__PURE__ */ React10.createElement(Input, { id: "phone-account", className: "w-48", placeholder: "\u624B\u673A\u53F7 / \u76CA\u4E16\u754C\u8D26\u53F7", autoComplete: "username" })), /* @__PURE__ */ React10.createElement("fieldset", null, /* @__PURE__ */ React10.createElement("legend", null, "\u767B\u5F55\u5E76\u8BFB\u53D6\u533A\u670D\u89D2\u8272"), /* @__PURE__ */ React10.createElement("div", { className: "bar login-phone-password" }, /* @__PURE__ */ React10.createElement("label", { htmlFor: "phone-password" }, "\u8D26\u53F7\u5BC6\u7801"), /* @__PURE__ */ React10.createElement(Input, { id: "phone-password", type: "password", className: "w-40", placeholder: "\u767B\u5F55\u5BC6\u7801", autoComplete: "current-password" }), /* @__PURE__ */ React10.createElement(Button, { id: "phone-login" }, "\u8D26\u53F7\u767B\u5F55")), /* @__PURE__ */ React10.createElement("div", { className: "bar login-phone-sms" }, /* @__PURE__ */ React10.createElement("label", { htmlFor: "phone-code" }, "\u77ED\u4FE1\u9A8C\u8BC1\u7801"), /* @__PURE__ */ React10.createElement(Input, { id: "phone-code", className: "w-28", placeholder: "\u9A8C\u8BC1\u7801", inputMode: "numeric", autoComplete: "one-time-code" }), /* @__PURE__ */ React10.createElement(Button, { id: "phone-send-code", variant: "outline" }, "\u53D1\u9001\u9A8C\u8BC1\u7801"), /* @__PURE__ */ React10.createElement(Button, { id: "phone-sms-login" }, "\u9A8C\u8BC1\u7801\u767B\u5F55"))), /* @__PURE__ */ React10.createElement("p", { id: "phone-hint", role: "status" }, "\u8BFB\u53D6\u89D2\u8272\u9700\u8981\u8FDE\u63A5\u6E38\u620F\u670D\u52A1\u5668\u3002\u767B\u5F55\u540E\u53EF\u9009\u62E9\u8981\u4FDD\u5B58\u7684\u89D2\u8272\u3002"), /* @__PURE__ */ React10.createElement("div", { id: "phone-result" }), /* @__PURE__ */ React10.createElement("div", { className: "bar login-action-row" }, /* @__PURE__ */ React10.createElement(Button, { id: "phone-save", disabled: true }, "\u4FDD\u5B58\u6240\u9009\u89D2\u8272")))), /* @__PURE__ */ React10.createElement("div", { id: "login-capture-status", hidden: true }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "cap-recover", variant: "outline", type: "button", hidden: true }, "\u6062\u590D\u91C7\u96C6\u73AF\u5883"), /* @__PURE__ */ React10.createElement("span", { id: "cap-hint", className: "warn", role: "status" })))), /* @__PURE__ */ React10.createElement(CardContent, { className: "login-channel-footer", id: "login-channel-footer", hidden: true }, /* @__PURE__ */ React10.createElement(Button, { id: "login-channel-back", type: "button", size: "sm", variant: "outline" }, "\u8FD4\u56DE\u9009\u62E9\u6E20\u9053")))), /* @__PURE__ */ React10.createElement(Panel, { title: "\u8D26\u53F7", help: "\u5BFC\u51FA\u7684\u8D26\u53F7\u5907\u4EFD\u542B\u767B\u5F55\u51ED\u8BC1\uFF0C\u8BF7\u59A5\u5584\u4FDD\u7BA1\u3002\u8D26\u53F7\u5207\u6362\u4E0E\u6682\u505C\u72B6\u6001\u5206\u522B\u4FDD\u5B58\u3002", titleAfter: /* @__PURE__ */ React10.createElement("div", { className: "account-panel-actions", role: "group", "aria-label": "\u8D26\u53F7\u64CD\u4F5C" }, /* @__PURE__ */ React10.createElement(Button, { id: "account-add", type: "button", "aria-label": "\u6DFB\u52A0\u8D26\u53F7", "aria-haspopup": "dialog", "aria-controls": "account-add-dialog" }, /* @__PURE__ */ React10.createElement("span", null, "\u6DFB\u52A0", /* @__PURE__ */ React10.createElement("span", { className: "account-action-suffix" }, "\u8D26\u53F7"))), /* @__PURE__ */ React10.createElement(Button, { id: "export-accounts", variant: "outline", "aria-label": "\u5BFC\u51FA\u8D26\u53F7" }, /* @__PURE__ */ React10.createElement("span", null, "\u5BFC\u51FA", /* @__PURE__ */ React10.createElement("span", { className: "account-action-suffix" }, "\u8D26\u53F7"))), /* @__PURE__ */ React10.createElement(Button, { id: "import-accounts", variant: "outline", "aria-label": "\u5BFC\u5165\u8D26\u53F7" }, /* @__PURE__ */ React10.createElement("span", null, "\u5BFC\u5165", /* @__PURE__ */ React10.createElement("span", { className: "account-action-suffix" }, "\u8D26\u53F7"))), /* @__PURE__ */ React10.createElement("input", { id: "import-accounts-file", type: "file", accept: ".json,application/json", hidden: true }), /* @__PURE__ */ React10.createElement("span", { className: "dim" }, "\u5907\u4EFD\u542B\u767B\u5F55\u51ED\u8BC1")) }, /* @__PURE__ */ React10.createElement("p", { id: "login-capture-notice", className: "dim", role: "status", hidden: true }, "\u65E7\u91C7\u96C6\u73AF\u5883\u5F85\u6062\u590D\uFF0C\u53EF\u6253\u5F00\u300C\u6DFB\u52A0\u8D26\u53F7\u300D\u67E5\u770B\u3002"), /* @__PURE__ */ React10.createElement("div", { id: "accounts" }), /* @__PURE__ */ React10.createElement("dialog", { id: "account-login-settings", "aria-labelledby": "account-login-settings-title" }, /* @__PURE__ */ React10.createElement("form", { id: "account-login-settings-form", className: "account-login-settings-form" }, /* @__PURE__ */ React10.createElement("h3", { id: "account-login-settings-title" }, "\u767B\u5F55\u8BBE\u7F6E"), /* @__PURE__ */ React10.createElement("div", { id: "account-login-settings-fields", className: "config-section" }), /* @__PURE__ */ React10.createElement("p", { id: "account-login-settings-status", role: "status" }), /* @__PURE__ */ React10.createElement("div", { className: "bar dialog-actions" }, /* @__PURE__ */ React10.createElement(Button, { id: "account-login-settings-save", type: "submit", size: "sm", disabled: true }, "\u4FDD\u5B58"), /* @__PURE__ */ React10.createElement(Button, { id: "account-login-settings-close", type: "button", size: "sm", variant: "outline" }, "\u5173\u95ED")))), /* @__PURE__ */ React10.createElement("div", { id: "account-detail-home", hidden: true }, /* @__PURE__ */ React10.createElement("details", { id: "account-details", className: "account-card-disclosure" }, /* @__PURE__ */ React10.createElement("summary", null, "\u89D2\u8272\u6982\u51B5"), /* @__PURE__ */ React10.createElement("div", { className: "who", id: "who" }, "\u7B49\u5F85\u8FDE\u63A5"), /* @__PURE__ */ React10.createElement("div", { className: "account-tools" }, /* @__PURE__ */ React10.createElement("div", { className: "bar", role: "group", "aria-label": "\u51ED\u8BC1" }, /* @__PURE__ */ React10.createElement("strong", null, "\u51ED\u8BC1"), /* @__PURE__ */ React10.createElement(Button, { id: "cred-show", variant: "outline" }, "\u663E\u793A\u51ED\u8BC1"), /* @__PURE__ */ React10.createElement(Button, { id: "cred-hide", variant: "outline" }, "\u6536\u8D77")), /* @__PURE__ */ React10.createElement("div", { className: "bar", role: "group", "aria-label": "\u533A\u670D" }, /* @__PURE__ */ React10.createElement("strong", null, "\u533A\u670D"), /* @__PURE__ */ React10.createElement(Button, { id: "load-worlds", variant: "outline" }, "\u52A0\u8F7D\u533A\u670D"), /* @__PURE__ */ React10.createElement(Input, { id: "world-input", "aria-label": "\u533A\u670D ID", placeholder: "\u533A\u670D ID", className: "w-32" }), /* @__PURE__ */ React10.createElement(Button, { id: "enter-world", variant: "outline" }, "\u8FDB\u5165\u8BE5\u533A\u670D"))), /* @__PURE__ */ React10.createElement("div", { id: "cred" }), /* @__PURE__ */ React10.createElement("div", { id: "worlds" }))))));
}
function generalPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement("div", { className: "grid gap-1" }, /* @__PURE__ */ React10.createElement("nav", { className: "resource-tabs segmented-tabs", id: "general-tabs", role: "tablist", "aria-label": "\u901A\u7528\u4E8C\u7EA7\u83DC\u5355" }, [["system", "\u7CFB\u7EDF\u7BA1\u7406"], ["users", "\u7528\u6237\u7BA1\u7406"], ["logs", "\u7528\u6237\u65E5\u5FD7"]].map(([key, label]) => /* @__PURE__ */ React10.createElement("button", { key, id: "general-tab-" + key, type: "button", role: "tab", "data-general-tab": key, "aria-controls": "general-" + key, "aria-selected": key === "system", "aria-current": key === "system" ? "page" : "false", tabIndex: key === "system" ? 0 : -1 }, label))), /* @__PURE__ */ React10.createElement("div", { id: "general-system", "data-general-panel": "system", role: "tabpanel", "aria-labelledby": "general-tab-system", className: "grid gap-2" }, /* @__PURE__ */ React10.createElement(Panel, { title: "\u7CFB\u7EDF\u7BA1\u7406", help: "\u7CFB\u7EDF\u7528\u6237\u4E0E\u6E38\u620F\u8D26\u53F7\u72EC\u7ACB\u3002\u9996\u6B21\u5728\u672C\u673A\u9875\u9762\u521B\u5EFA\u7BA1\u7406\u5458\uFF1B\u767B\u5F55\u4FDD\u62A4\u5173\u95ED\u65F6\uFF0C\u7528\u6237\u7BA1\u7406\u4ECD\u9700\u7BA1\u7406\u5458\u767B\u5F55\u3002" }, /* @__PURE__ */ React10.createElement("div", { className: "system-management", dangerouslySetInnerHTML: { __html: systemManagementMarkup } })), /* @__PURE__ */ React10.createElement("div", { id: "admin-resource-panel", hidden: true }, /* @__PURE__ */ React10.createElement(Panel, { title: "\u8D44\u6E90\u7248\u672C", collapseId: "general-resource-content", help: "\u914D\u7F6E\u4E0E\u5730\u56FE\u5168\u90E8\u6821\u9A8C\u901A\u8FC7\u540E\u4E00\u8D77\u542F\u7528\uFF0C\u5931\u8D25\u65F6\u7EE7\u7EED\u4F7F\u7528\u65E7\u8D44\u6E90\u3002\u6307\u5B9A\u914D\u7F6E\u6587\u4EF6\u4ECD\u4F18\u5148\u3002" }, /* @__PURE__ */ React10.createElement("div", { id: "resource-version" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "resource-version-refresh", type: "button", size: "sm" }, "\u5237\u65B0\u7248\u672C\u72B6\u6001"), /* @__PURE__ */ React10.createElement(
    Button,
    {
      id: "resource-wxapkg-upload",
      type: "button",
      size: "sm",
      variant: "outline",
      "aria-describedby": "resource-wxapkg-help"
    },
    "\u4E0A\u4F20 wxapkg"
  ), /* @__PURE__ */ React10.createElement(Button, { id: "resource-version-sync", type: "button", size: "sm", variant: "outline" }, "\u624B\u52A8\u540C\u6B65\u914D\u7F6E\u4E0E\u5730\u56FE"), /* @__PURE__ */ React10.createElement(Button, { id: "resource-art-sync", type: "button", size: "sm", variant: "outline", disabled: true }, "\u540C\u6B65\u672C\u673A\u56FE\u7247"), /* @__PURE__ */ React10.createElement(Button, { id: "resource-art-fetch", type: "button", size: "sm", variant: "outline", disabled: true }, "\u4ECE CDN \u8865\u56FE")), /* @__PURE__ */ React10.createElement("input", { id: "resource-wxapkg-files", type: "file", accept: ".wxapkg", multiple: true, hidden: true }), /* @__PURE__ */ React10.createElement("p", { id: "resource-wxapkg-help", className: "dim" }, "\u4E0A\u4F20\u65F6\u540C\u65F6\u9009\u62E9\u540C\u7248 ", /* @__PURE__ */ React10.createElement("code", null, "__APP__.wxapkg"), " \u548C ", /* @__PURE__ */ React10.createElement("code", null, "_src_chunks_.wxapkg"), "\u3002"), /* @__PURE__ */ React10.createElement("div", { id: "resource-version-status", role: "status" }, "\u7B49\u5F85\u8BFB\u53D6"), /* @__PURE__ */ React10.createElement("div", { id: "resource-art-status", role: "status" }, "\u7B49\u5F85\u8BFB\u53D6\u56FE\u7247\u72B6\u6001"), /* @__PURE__ */ React10.createElement("div", { className: "config-row", "data-kind": "switch" }, /* @__PURE__ */ React10.createElement("label", { className: "config-label", htmlFor: "resource-auto-update" }, "\u914D\u7F6E\u4E0E\u5730\u56FE\u81EA\u52A8\u66F4\u65B0"), /* @__PURE__ */ React10.createElement("div", { className: "config-control" }, /* @__PURE__ */ React10.createElement(Switch, { id: "resource-auto-update", className: "p-0", disabled: true }))), /* @__PURE__ */ React10.createElement("p", { className: "dim" }, "\u4E5F\u53EF\u5728\u63A7\u5236\u53F0\u9879\u76EE\u76EE\u5F55\u8FD0\u884C ", /* @__PURE__ */ React10.createElement("code", null, "npm run sync-resources")))))), /* @__PURE__ */ React10.createElement("div", { id: "general-users", "data-general-panel": "users", role: "tabpanel", "aria-labelledby": "general-tab-users", hidden: true }, /* @__PURE__ */ React10.createElement(Panel, { title: "\u7CFB\u7EDF\u7528\u6237\u7BA1\u7406", titleAfter: /* @__PURE__ */ React10.createElement("div", { id: "sys-users-actions", className: "system-title-actions", hidden: true }, /* @__PURE__ */ React10.createElement(Button, { id: "sys-show-defaults", type: "button", size: "sm", variant: "outline", "aria-haspopup": "dialog", "aria-controls": "sys-defaults-dialog", disabled: true }, "\u9ED8\u8BA4\u8D44\u6E90\u9650\u5236"), /* @__PURE__ */ React10.createElement(Button, { id: "sys-show-create", type: "button", size: "sm", variant: "outline", "aria-haspopup": "dialog", "aria-controls": "sys-create-dialog" }, "\u65B0\u589E\u7528\u6237")) }, /* @__PURE__ */ React10.createElement("div", { className: "system-management", dangerouslySetInnerHTML: { __html: systemUsersMarkup } }))), /* @__PURE__ */ React10.createElement("div", { id: "general-logs", "data-general-panel": "logs", role: "tabpanel", "aria-labelledby": "general-tab-logs", hidden: true }, /* @__PURE__ */ React10.createElement(Panel, { title: "\u7528\u6237\u65E5\u5FD7", titleAfter: /* @__PURE__ */ React10.createElement("div", { id: "sys-logs-actions", className: "system-title-actions", hidden: true }, /* @__PURE__ */ React10.createElement(Button, { id: "sys-clear-audit", type: "button", size: "sm", variant: "destructive", "aria-haspopup": "dialog", "aria-controls": "sys-clear-audit-dialog", disabled: true }, "\u6E05\u7406\u65E5\u5FD7")) }, /* @__PURE__ */ React10.createElement("div", { className: "system-management", dangerouslySetInnerHTML: { __html: systemAuditMarkup } })))));
}
function guildPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement("div", { className: "grid gap-2" }, /* @__PURE__ */ React10.createElement(Panel, { title: "\u8054\u76DF\u798F\u5229" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "guild-refresh", variant: "outline" }, "\u5237\u65B0\u8054\u76DF"), /* @__PURE__ */ React10.createElement("span", { id: "guild-welfare-action", hidden: true })), /* @__PURE__ */ React10.createElement("div", { id: "guild-view", className: "progression-view", "aria-live": "polite" })), /* @__PURE__ */ React10.createElement(Panel, { title: "\u8054\u76DF\u5546\u8239", help: "\u53EA\u8BFB\u603B\u89C8\uFF0C\u6BCF\u5206\u949F\u81EA\u52A8\u5237\u65B0\u3002\u8239\u578B\u5206\u7D2B\u5C0F\u8239\u3001\u6A59\u4E2D\u8239\u3001\u7EA2\u5927\u8239\uFF1B\u5360\u8231\u540E\u9700\u5907\u9F50\u8BE5\u8231\u8D27\u7269\uFF0C\u5168\u90E8\u5907\u9F50\u6216\u5012\u8BA1\u65F6\u7ED3\u675F\u540E\u5F00\u8239\u53D1\u5956\u3002\u81EA\u52A8\u5750\u8239\u5728\u300C\u914D\u7F6E \u2192 \u6D3B\u52A8 \u2192 \u5468\u671F\u6027\u6D3B\u52A8 \u2192 \u8054\u76DF\u5546\u8239\u300D\u8BBE\u7F6E\u3002" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "guild-ship-refresh", variant: "outline", size: "sm" }, "\u5237\u65B0\u5546\u8239"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-guild-ship" }, "\u914D\u7F6E\u8054\u76DF\u5546\u8239"), /* @__PURE__ */ React10.createElement("span", { className: "warn" }, "60 \u79D2\u81EA\u52A8\u5237\u65B0"), /* @__PURE__ */ React10.createElement("span", { id: "guild-ship-updated", className: "dim", role: "status" })), /* @__PURE__ */ React10.createElement("div", { id: "guild-ship-view", className: "progression-view", "aria-live": "polite" })), /* @__PURE__ */ React10.createElement(Panel, { title: "\u8054\u76DF\u6C42\u52A9" }, /* @__PURE__ */ React10.createElement("div", { className: "menu-status-row" }, /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-guild-mutual" }, "\u914D\u7F6E\u5E38\u9A7B\u8054\u76DF\u4E92\u52A9"), /* @__PURE__ */ React10.createElement("span", { className: "dim", "data-menu-status": "guild-mutual" }, "\u72B6\u6001\u672A\u540C\u6B65")), /* @__PURE__ */ React10.createElement("div", { id: "guild-aid-view", className: "progression-view" })), /* @__PURE__ */ React10.createElement("div", { className: "bar menu-inline-links", id: "guild-cooperation-links" }, /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-guild-recruit" }, "\u914D\u7F6E\u8054\u76DF\u81EA\u52A9\u52DF\u5175"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-guild-fort" }, "\u914D\u7F6E\u8054\u76DF\u5DE5\u4E8B\u6350\u6599"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-cityWar" }, "\u914D\u7F6E\u57CE\u6218\u63A5\u7EED")), /* @__PURE__ */ React10.createElement(Panel, { title: "\u8054\u76DF\u79D1\u6280", help: "\u5F53\u524D\u89D2\u8272\u7684\u79D1\u6280\u7B49\u7EA7\u4E0E\u52A0\u6210\u3002\u5347\u7EA7\u53EA\u6267\u884C\u4E00\u7EA7\uFF0C\u6263\u9664\u5BF9\u5E94\u79D1\u6280\u70B9\uFF1B\u53D1\u9001\u524D\u91CD\u65B0\u6838\u5BF9\u7B49\u7EA7\u3001\u9636\u6BB5\u3001\u524D\u7F6E\u79D1\u6280\u548C\u8D39\u7528\u3002" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { id: "guild-tech-refresh", variant: "outline", size: "sm" }, "\u5237\u65B0\u79D1\u6280"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-guild-tech" }, "\u7814\u7A76\u8BBE\u7F6E")), /* @__PURE__ */ React10.createElement("div", { id: "guild-tech-view", className: "progression-view", "aria-live": "polite" }))));
}
function seasonPage() {
  const tabs2 = [["overview", "\u6982\u89C8"], ["merit", "\u529F\u52CB\u699C"], ["tech", "\u79D1\u6280\u699C"], ["mail", "\u90AE\u4EF6\u529F\u52CB"], ["team", "\u8D5B\u5B63\u7EC4\u961F"]];
  return renderToStaticMarkup2(
    /* @__PURE__ */ React10.createElement(Panel, { title: "\u8D5B\u5B63\u603B\u89C8", titleAfter: /* @__PURE__ */ React10.createElement(Button, { id: "season-refresh", size: "sm", variant: "outline" }, "\u5237\u65B0") }, /* @__PURE__ */ React10.createElement("nav", { className: "segmented-tabs", role: "tablist", "aria-label": "\u8D5B\u5B63\u603B\u89C8" }, tabs2.map(([id, label], index) => /* @__PURE__ */ React10.createElement(
      "button",
      {
        key: id,
        type: "button",
        id: "season-tab-" + id,
        "data-season-view": id,
        role: "tab",
        "aria-controls": "season-result",
        "aria-selected": index === 0,
        tabIndex: index === 0 ? 0 : -1
      },
      label
    ))), /* @__PURE__ */ React10.createElement("p", { id: "season-status", className: "dim", role: "status" }), /* @__PURE__ */ React10.createElement("div", { id: "season-result", role: "tabpanel", "aria-labelledby": "season-tab-overview" }))
  );
}
function chatPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement(React10.Fragment, null, /* @__PURE__ */ React10.createElement(Card, null, /* @__PURE__ */ React10.createElement(CardHeader, { className: "chat-page-heading" }, /* @__PURE__ */ React10.createElement(CardTitle, null, "\u804A\u5929"), /* @__PURE__ */ React10.createElement(Button, { id: "chat-refresh", type: "button", size: "sm", variant: "outline", disabled: true }, "\u5237\u65B0\u6D88\u606F")), /* @__PURE__ */ React10.createElement(CardContent, { className: "chat-page-content" }, /* @__PURE__ */ React10.createElement("div", { className: "segmented-tabs chat-channels", role: "group", "aria-label": "\u804A\u5929\u9891\u9053" }, /* @__PURE__ */ React10.createElement("button", { type: "button", className: "chat-channel-button", "data-chat-channel": "world", "aria-current": "page" }, "\u4E16\u754C"), /* @__PURE__ */ React10.createElement("button", { type: "button", className: "chat-channel-button", "data-chat-channel": "system" }, "\u7CFB\u7EDF"), /* @__PURE__ */ React10.createElement("button", { type: "button", className: "chat-channel-button", "data-chat-channel": "guild" }, "\u8054\u76DF"), /* @__PURE__ */ React10.createElement("button", { type: "button", className: "chat-channel-button", "data-chat-channel": "private" }, "\u79C1\u804A")), /* @__PURE__ */ React10.createElement("div", { id: "chat-thread", className: "bar", hidden: true }, /* @__PURE__ */ React10.createElement(Button, { id: "chat-back", type: "button", size: "sm", variant: "outline" }, "\u8FD4\u56DE\u4F1A\u8BDD"), /* @__PURE__ */ React10.createElement("strong", { id: "chat-thread-name" })), /* @__PURE__ */ React10.createElement("p", { id: "chat-status", className: "dim", role: "status" }, "\u8BF7\u9009\u62E9\u8D26\u53F7"), /* @__PURE__ */ React10.createElement("div", { id: "chat-scroll", "aria-label": "\u804A\u5929\u6D88\u606F", role: "region", tabIndex: 0, hidden: true }, /* @__PURE__ */ React10.createElement("ul", { id: "chat-messages" })), /* @__PURE__ */ React10.createElement("form", { id: "chat-compose", "aria-label": "\u53D1\u9001\u804A\u5929\u6D88\u606F", hidden: true }, /* @__PURE__ */ React10.createElement("div", { id: "chat-emoji-panel", hidden: true }, /* @__PURE__ */ React10.createElement("div", { id: "chat-emoji-groups", className: "segmented-tabs", role: "group", "aria-label": "\u8868\u60C5\u5206\u7EC4" }), /* @__PURE__ */ React10.createElement("div", { id: "chat-emoji-items", role: "group", "aria-label": "\u9009\u62E9\u8868\u60C5" }), /* @__PURE__ */ React10.createElement("p", { id: "chat-emoji-status", className: "dim chat-feedback", role: "status" })), /* @__PURE__ */ React10.createElement("div", { className: "chat-compose-row" }, /* @__PURE__ */ React10.createElement(Button, { id: "chat-emoji-toggle", type: "button", size: "sm", variant: "outline", "aria-controls": "chat-emoji-panel", "aria-expanded": "false" }, "\u8868\u60C5"), /* @__PURE__ */ React10.createElement(Input, { id: "chat-text", type: "text", maxLength: 150, autoComplete: "off", "aria-label": "\u804A\u5929\u6D88\u606F", placeholder: "\u8F93\u5165\u6D88\u606F" }), /* @__PURE__ */ React10.createElement(Button, { id: "chat-send", type: "submit", size: "sm", disabled: true }, "\u53D1\u9001")), /* @__PURE__ */ React10.createElement("p", { id: "chat-send-status", className: "dim chat-feedback", role: "status" })))), /* @__PURE__ */ React10.createElement("dialog", { id: "chat-profile-dialog", "aria-labelledby": "chat-profile-title" }, /* @__PURE__ */ React10.createElement(Card, null, /* @__PURE__ */ React10.createElement(CardHeader, { className: "chat-page-heading" }, /* @__PURE__ */ React10.createElement(CardTitle, { id: "chat-profile-title" }, "\u73A9\u5BB6\u8D44\u6599"), /* @__PURE__ */ React10.createElement("form", { method: "dialog" }, /* @__PURE__ */ React10.createElement(Button, { type: "submit", size: "sm", variant: "outline", autoFocus: true }, "\u5173\u95ED"))), /* @__PURE__ */ React10.createElement(CardContent, { id: "chat-profile-body" })))));
}
function snowballPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement("div", { className: "grid gap-2" }, /* @__PURE__ */ React10.createElement(Panel, { title: "\u8D70\u6C5F\u8E0F\u6D6A", help: "\u8BFB\u5F53\u524D\u68CB\u5C40\u76D8\u9762\u5E76\u81EA\u52A8\u6C42\u89E3\uFF1A\u7537\u4F19\u4F34\u8FDE\u5C04\u6253\u5404\u5217\u6700\u524D\u654C\u4EBA\u3001\u5973\u4F19\u4F34\u6574\u5217\u4F24\u5BB3\uFF0C\u540C\u529B\u91CF\u5408\u5E76\u7FFB\u500D\uFF1B\u5C0F\u602A/\u5927\u602A\u6BCF\u56DE\u5408\u524D\u8FDB\u4E00\u6B65\uFF0C\u6700\u8D34\u8FD1\u4E00\u6392\u6CA1\u6253\u6B7B\u5373\u5931\u8D25\uFF1B\u51B0\u51BB\u7B26\u8DF3\u8FC7\u63A8\u8FDB\u3001\u706B\u7130\u7B26\u6E05\u6574\u5217\u3002\u6C42\u89E3\u5F15\u64CE\u79FB\u690D\u81EA\u7B2C\u4E09\u65B9\u8D70\u6C5F\u76D8\u9762\u6C42\u89E3\u5668\uFF0C\u6BCF\u6B65\u4EE5\u670D\u52A1\u5668\u56DE\u5305\u4E3A\u51C6\u3002\u81EA\u52A8\u6302\u673A\u5728\u300C\u914D\u7F6E \u2192 \u6D3B\u52A8 \u2192 \u9650\u65F6\u6D3B\u52A8 \u2192 \u8D70\u6C5F\u8E0F\u6D6A\u300D\u8BBE\u7F6E\u3002" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#activity-hub" }, "\u6D3B\u52A8\u76EE\u5F55"), /* @__PURE__ */ React10.createElement(Button, { id: "snowball-refresh", variant: "outline", size: "sm" }, "\u5237\u65B0\u76D8\u9762"), /* @__PURE__ */ React10.createElement(Input, { id: "snowball-multiplier", type: "number", placeholder: "\u500D\u7387", className: "w-24", defaultValue: "1", "aria-label": "\u5F00\u5C40\u500D\u7387" }), /* @__PURE__ */ React10.createElement(Button, { id: "snowball-start", variant: "outline", size: "sm" }, "\u5F00\u65B0\u5C40"), /* @__PURE__ */ React10.createElement(Button, { id: "snowball-step", variant: "default", size: "sm" }, "\u6267\u884C\u4E00\u6B65"), /* @__PURE__ */ React10.createElement(Button, { id: "snowball-solve", variant: "default", size: "sm" }, "\u81EA\u52A8\u6C42\u89E3\u672C\u5C40"), /* @__PURE__ */ React10.createElement(Button, { id: "snowball-claim", variant: "outline", size: "sm" }, "\u9886\u53D6\u79EF\u5206\u6863"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-snowball" }, "\u914D\u7F6E\u8D70\u6C5F\u8E0F\u6D6A"), /* @__PURE__ */ React10.createElement("span", { id: "snowball-updated", className: "dim", role: "status" })), /* @__PURE__ */ React10.createElement("div", { id: "snowball-view", className: "progression-view", "aria-live": "polite" }))));
}
function snapPage() {
  return renderToStaticMarkup2(/* @__PURE__ */ React10.createElement("div", { className: "grid gap-2" }, /* @__PURE__ */ React10.createElement(Panel, { title: "\u6C34\u4E16\u754C\u724C", help: "\u8BFB\u53D6\u4EBA\u673A\u76D8\u9762\u548C\u771F\u4EBA\u5339\u914D\u8FDB\u5EA6\u3002\u4EBA\u673A\u5EFA\u8BAE\u6309\u57FA\u7840\u6218\u529B\u4F30\u503C\uFF0C\u4E0D\u6A21\u62DF\u672A\u77E5\u89E6\u53D1\u6548\u679C\uFF1B\u771F\u4EBA\u5BF9\u5C40\u4F7F\u7528\u6E38\u620F\u5185\u7F6E\u6258\u7BA1\u3002\u5355\u6B65\u59CB\u7EC8\u53D7\u5DF2\u4FDD\u5B58\u7684\u603B\u5F00\u5173\u3001\u6B21\u6570\u3001\u4FDD\u7559\u91CF\u4E0E\u8D44\u6E90\u9884\u7B97\u7EA6\u675F\u3002" }, /* @__PURE__ */ React10.createElement("div", { className: "bar" }, /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#activity-hub" }, "\u6D3B\u52A8\u76EE\u5F55"), /* @__PURE__ */ React10.createElement(Button, { id: "snap-refresh", variant: "outline", size: "sm" }, "\u5237\u65B0\u76D8\u9762"), /* @__PURE__ */ React10.createElement(Button, { id: "snap-step", variant: "default", size: "sm", disabled: true }, "\u6309\u4FDD\u5B58\u7B56\u7565\u6267\u884C\u4E00\u6B65"), /* @__PURE__ */ React10.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-snap" }, "\u8C03\u6574\u6C34\u4E16\u754C\u724C\u7B56\u7565"), /* @__PURE__ */ React10.createElement("span", { id: "snap-updated", className: "dim", role: "status" })), /* @__PURE__ */ React10.createElement("p", { id: "snap-status", className: "dim", role: "status" }, "\u8FDE\u63A5\u8D26\u53F7\u540E\u5237\u65B0\u76D8\u9762\u3002\u8BFB\u53D6\u4E0D\u4F1A\u5F00\u65B0\u5C40\u6216\u5339\u914D\u3002"), /* @__PURE__ */ React10.createElement("div", { id: "snap-board", className: "snap-fields", "aria-label": "\u6C34\u4E16\u754C\u724C\u6218\u573A" }), /* @__PURE__ */ React10.createElement("div", { id: "snap-hand", className: "snap-hand", "aria-label": "\u5F53\u524D\u624B\u724C" }), /* @__PURE__ */ React10.createElement("div", { id: "snap-plan", className: "progression-view", "aria-live": "polite" }))));
}

// src/ui/settings.tsx
import * as React11 from "react";
import { renderToStaticMarkup as renderToStaticMarkup3 } from "react-dom/server";
import { ArrowDown, ArrowUp } from "lucide-react";
function settingsPage() {
  return renderToStaticMarkup3(/* @__PURE__ */ React11.createElement("div", { id: "config-root" }, /* @__PURE__ */ React11.createElement("p", { className: "config-message", id: "config-recovery", role: "status", hidden: true }), /* @__PURE__ */ React11.createElement("div", { className: "bar config-menu-tools" }, /* @__PURE__ */ React11.createElement("button", { id: "config-return", type: "button", className: "config-small-button", hidden: true }, "\u8FD4\u56DE\u6765\u6E90"), /* @__PURE__ */ React11.createElement("input", { id: "config-menu-search", type: "search", className: "config-input", placeholder: "\u529F\u80FD\u6216\u53C2\u6570\u540D\u79F0", "aria-label": "\u67E5\u627E\u529F\u80FD\u6216\u53C2\u6570", "aria-controls": "config-menu-results" }), /* @__PURE__ */ React11.createElement("div", { className: "config-actions" }, /* @__PURE__ */ React11.createElement(Button, { id: "config-import", type: "button", size: "sm", variant: "outline", disabled: true }, "\u5BFC\u5165"), /* @__PURE__ */ React11.createElement(Button, { id: "config-export", type: "button", size: "sm", variant: "outline", disabled: true }, "\u5BFC\u51FA"), /* @__PURE__ */ React11.createElement(Button, { id: "config-save", type: "submit", size: "sm", form: "config-form", "aria-label": "\u4FDD\u5B58\u914D\u7F6E", disabled: true }, "\u4FDD\u5B58"), /* @__PURE__ */ React11.createElement(Button, { id: "config-history", type: "button", size: "sm", variant: "outline", disabled: true }, "\u5FEB\u7167"), /* @__PURE__ */ React11.createElement("input", { id: "config-file", type: "file", accept: ".json,application/json", hidden: true }))), /* @__PURE__ */ React11.createElement("div", { id: "config-menu-results", className: "config-menu-results", hidden: true }), /* @__PURE__ */ React11.createElement("div", { className: "resource-tabs segmented-tabs", role: "tablist", "aria-label": "\u914D\u7F6E\u5206\u7C7B" }, [["base", "\u57FA\u5730"], ["world", "\u4E16\u754C"], ["heroes", "\u82F1\u96C4"], ["daily", "\u65E5\u5E38"], ["activity", "\u6D3B\u52A8"]].map(
    ([key, title], index) => /* @__PURE__ */ React11.createElement("button", { key, type: "button", role: "tab", id: "config-tab-" + key, "data-config-tab": key, "aria-controls": "config-panel-" + key, "aria-selected": index === 0, tabIndex: index === 0 ? 0 : -1 }, title)
  )), /* @__PURE__ */ React11.createElement("form", { id: "config-form", noValidate: true }, /* @__PURE__ */ React11.createElement("div", { id: "config-fields", className: "config-sheet" }, /* @__PURE__ */ React11.createElement("p", { className: "config-empty" }, "\u8F7D\u5165\u5F53\u524D\u8D26\u53F7\u540E\u5373\u53EF\u8BBE\u7F6E\u3002"))), /* @__PURE__ */ React11.createElement("div", { className: "config-foot" }, /* @__PURE__ */ React11.createElement(Button, { id: "config-reload", type: "button", size: "sm", variant: "ghost", "aria-label": "\u91CD\u65B0\u8F7D\u5165\u5DF2\u4FDD\u5B58\u914D\u7F6E", disabled: true }, "\u91CD\u65B0\u8F7D\u5165"), /* @__PURE__ */ React11.createElement("span", { id: "config-state", role: "status", "aria-live": "polite", hidden: true }), /* @__PURE__ */ React11.createElement("span", { id: "config-saved-time" })), /* @__PURE__ */ React11.createElement("section", { className: "config-preview", "aria-labelledby": "config-preview-title" }, /* @__PURE__ */ React11.createElement("div", { className: "config-preview-head" }, /* @__PURE__ */ React11.createElement("div", { className: "title-with-help" }, /* @__PURE__ */ React11.createElement("h3", { id: "config-preview-title" }, "\u6267\u884C\u9884\u89C8"), /* @__PURE__ */ React11.createElement(HelpTip, { title: "\u53EA\u8BFB\u9884\u89C8" }, "\u6309\u5F53\u524D\u8349\u7A3F\u8BFB\u53D6\u771F\u5B9E\u72B6\u6001\uFF0C\u53EA\u8BA1\u7B97\u8BA1\u5212\uFF0C\u4E0D\u6D88\u8017\u8D44\u6E90\u3002\u8BA1\u5212\u662F\u5F53\u524D\u5FEB\u7167\uFF0C\u6267\u884C\u524D\u4ECD\u4F1A\u91CD\u65B0\u68C0\u67E5\u6761\u4EF6\u3002\u57FA\u5730\u3001\u4E07\u5428\u3001\u82F1\u96C4\u3001\u65E5\u5E38\u3001\u8054\u76DF/\u57CE\u6218\u4E0E\u953B\u9020\u90FD\u53EF\u9009\u62E9\u3002\u6D3B\u52A8\u9884\u89C8\u5C55\u793A\u5F00\u653E\u72B6\u6001\u3002")), /* @__PURE__ */ React11.createElement("div", { className: "config-preview-controls" }, /* @__PURE__ */ React11.createElement("label", { htmlFor: "config-preview-scope" }, "\u8303\u56F4"), /* @__PURE__ */ React11.createElement("select", { id: "config-preview-scope", "aria-label": "\u9884\u89C8\u8303\u56F4", className: "config-select", defaultValue: "current" }, /* @__PURE__ */ React11.createElement("option", { value: "current" }, "\u5F53\u524D\u5206\u7C7B"), /* @__PURE__ */ React11.createElement("option", { value: "base" }, "\u57FA\u5730\u5168\u90E8\u9879\u76EE"), /* @__PURE__ */ React11.createElement("option", { value: "world" }, "\u4E07\u5428\u5DE8\u8F6E"), /* @__PURE__ */ React11.createElement("option", { value: "radar" }, "\u8054\u76DF\u60C5\u62A5"), /* @__PURE__ */ React11.createElement("option", { value: "pirateHunt" }, "\u6D77\u76D7\u9996\u6740"), /* @__PURE__ */ React11.createElement("option", { value: "pirateSweep" }, "\u6D77\u76D7\u65E5\u5E38\u626B\u8361"), /* @__PURE__ */ React11.createElement("option", { value: "worldBoss" }, "\u4E16\u754CBoss\u9996\u6218"), /* @__PURE__ */ React11.createElement("option", { value: "cityWar" }, "\u8054\u76DF/\u57CE\u6218"), /* @__PURE__ */ React11.createElement("option", { value: "forge" }, "\u88C5\u5907\u953B\u9020"), /* @__PURE__ */ React11.createElement("option", { value: "heroes" }, "\u82F1\u96C4\u517B\u6210"), /* @__PURE__ */ React11.createElement("option", { value: "daily" }, "\u65E5\u5E38\u4EFB\u52A1\u4E0E\u9886\u5956"), /* @__PURE__ */ React11.createElement("option", { value: "activity" }, "\u6D3B\u52A8\u72B6\u6001\uFF08\u53EA\u8BFB\uFF09"), /* @__PURE__ */ React11.createElement("option", { value: "fleetDispatch" }, "\u8230\u961F\u8C03\u5EA6\uFF08\u53EA\u8BFB\uFF09")), /* @__PURE__ */ React11.createElement(Button, { id: "config-preview", type: "button", size: "sm", variant: "outline", "aria-label": "\u53EA\u8BFB\u9884\u89C8\u8BA1\u5212", disabled: true }, "\u53EA\u8BFB\u9884\u89C8"))), /* @__PURE__ */ React11.createElement("div", { id: "config-usage" }), /* @__PURE__ */ React11.createElement("div", { id: "config-preview-result", "aria-live": "polite" })), /* @__PURE__ */ React11.createElement("template", { id: "config-switch-template" }, /* @__PURE__ */ React11.createElement("button", { type: "button", role: "switch", "aria-checked": "false", "data-state": "unchecked", className: "config-switch" }, /* @__PURE__ */ React11.createElement("span", { className: "config-switch-track", "aria-hidden": "true" }, /* @__PURE__ */ React11.createElement("span", { className: "config-switch-thumb" })))), /* @__PURE__ */ React11.createElement("template", { id: "config-order-up-icon" }, /* @__PURE__ */ React11.createElement(ArrowUp, { size: 14, "aria-hidden": "true", focusable: "false" })), /* @__PURE__ */ React11.createElement("template", { id: "config-order-down-icon" }, /* @__PURE__ */ React11.createElement(ArrowDown, { size: 14, "aria-hidden": "true", focusable: "false" }))));
}

// src/ui/console.tsx
function idlePanel(tasks, configMenu2) {
  const modules = tasks.filter((task) => task.idleGroup);
  const categories = Object.entries(configMenu2);
  const modulesFor = (targets) => targets.flatMap((target) => modules.filter((task) => task.configTarget === target));
  const rows = (items) => /* @__PURE__ */ React12.createElement("div", { className: "task-grid idle-module-grid" }, items.map((t) => /* @__PURE__ */ React12.createElement("div", { className: "task-setting", key: t.key }, /* @__PURE__ */ React12.createElement("div", { className: "task-label-block" }, /* @__PURE__ */ React12.createElement("div", { className: "task-label-line" }, /* @__PURE__ */ React12.createElement("label", { htmlFor: "auto-" + t.key }, t.idleLabel || t.label), t.help && /* @__PURE__ */ React12.createElement(HelpTip, { title: t.label }, t.help)), /* @__PURE__ */ React12.createElement("span", { className: "dim task-activity-blocker", id: "activity-blocker-" + t.key, hidden: true }), ["treasure.enabled", "cityWar.enabled", "cityWar.defenceEnabled"].includes(t.key) && /* @__PURE__ */ React12.createElement("span", { className: "dim task-activity-blocker idle-fleet-scan", id: "idle-fleet-scan-" + t.key, hidden: true })), /* @__PURE__ */ React12.createElement("div", { className: "idle-module-actions" }, /* @__PURE__ */ React12.createElement(Button, { type: "button", size: "sm", variant: "outline", id: "idle-config-" + t.key, "data-menu-route": "#config-group-" + t.configTarget, "aria-label": "\u914D\u7F6E" + (t.idleLabel || t.label) }, "\u914D\u7F6E"), /* @__PURE__ */ React12.createElement(Switch, { id: "auto-" + t.key, "data-auto-task": t.key, "data-setting-control": "", className: "p-0", disabled: true })))));
  return renderToStaticMarkup4(/* @__PURE__ */ React12.createElement("div", { className: "grid gap-1" }, /* @__PURE__ */ React12.createElement("div", { className: "bar" }, /* @__PURE__ */ React12.createElement(Input, { id: "idle-search", type: "search", "aria-label": "\u67E5\u627E\u529F\u80FD", placeholder: "\u8F93\u5165\u529F\u80FD\u540D\u79F0", className: "w-56" }), /* @__PURE__ */ React12.createElement("label", { htmlFor: "idle-filter" }, "\u663E\u793A"), /* @__PURE__ */ React12.createElement("select", { id: "idle-filter", defaultValue: "all" }, /* @__PURE__ */ React12.createElement("option", { value: "all" }, "\u5168\u90E8"), /* @__PURE__ */ React12.createElement("option", { value: "enabled" }, "\u5DF2\u5F00\u542F"), /* @__PURE__ */ React12.createElement("option", { value: "disabled" }, "\u672A\u5F00\u542F")), /* @__PURE__ */ React12.createElement("span", { id: "idle-filter-count", role: "status" })), /* @__PURE__ */ React12.createElement("nav", { className: "config-subtabs segmented-tabs", "aria-label": "\u6302\u673A\u8BBE\u7F6E\u5206\u7EC4", role: "tablist" }, categories.map(([id, category], index) => /* @__PURE__ */ React12.createElement("button", { type: "button", key: id, role: "tab", id: "idle-tab-" + index, "data-idle-group": index, "aria-selected": index === 0, "aria-controls": "idle-group-" + index }, category.title))), categories.map(([id, category], index) => /* @__PURE__ */ React12.createElement("section", { key: id, id: "idle-group-" + index, "data-idle-panel": index, role: "tabpanel", "aria-labelledby": "idle-tab-" + index, hidden: index !== 0 }, /* @__PURE__ */ React12.createElement(Card, null, /* @__PURE__ */ React12.createElement(CardHeader, null, /* @__PURE__ */ React12.createElement(CardTitle, null, category.title)), /* @__PURE__ */ React12.createElement(CardContent, null, category.families ? category.families.map((family) => {
    const items = modulesFor(family.groups);
    return items.length > 0 && /* @__PURE__ */ React12.createElement("details", { className: "idle-family", key: family.id, open: true }, /* @__PURE__ */ React12.createElement("summary", null, family.title), rows(items));
  }) : rows(modulesFor(category.groups ?? []))))))));
}
function action(id, label, variant = "outline", disabled = false) {
  return renderToStaticMarkup4(/* @__PURE__ */ React12.createElement(Button, { id, variant, disabled }, label));
}
function stagePanel() {
  return renderToStaticMarkup4(
    /* @__PURE__ */ React12.createElement("div", { className: "grid gap-2" }, /* @__PURE__ */ React12.createElement(Card, { id: "manual-mainline" }, /* @__PURE__ */ React12.createElement(CardHeader, null, /* @__PURE__ */ React12.createElement(CardTitle, { className: "title-with-help" }, "\u6311\u6218\u4E3B\u7EBF\u5173\u5361", /* @__PURE__ */ React12.createElement(HelpTip, { title: "\u6311\u6218\u4E3B\u7EBF\u5173\u5361" }, "\u201C\u6B21\u6570\u201D\u6307\u540C\u4E00\u5173\u8FDE\u7EED\u6218\u8D25\u591A\u5C11\u6B21\u540E\u505C\u6B62\u3002\u624B\u52A8\u548C\u6302\u673A\u7684\u4E3B\u7EBF\u3001\u8BD5\u70BC\u6311\u6218\u4E4B\u95F4\u81F3\u5C11\u95F4\u9694 5 \u79D2\u3002\u901A\u5173\u540E\u8FDE\u7EED\u5931\u8D25\u6B21\u6570\u6E05\u96F6\uFF0C\u6218\u679C\u672A\u786E\u8BA4\u65F6\u505C\u6B62\u3002\u53C2\u8003\u6218\u529B\u53D6\u540C\u5173\u5DF2\u540C\u6B65\u6218\u62A5\u4E2D\u6700\u9AD8\u4E00\u6CE2\u654C\u65B9\u6218\u529B\u3002"), /* @__PURE__ */ React12.createElement("span", { id: "stage-view", className: "heading-status", role: "status", "aria-live": "polite" }, "\u672A\u540C\u6B65"))), /* @__PURE__ */ React12.createElement(CardContent, null, /* @__PURE__ */ React12.createElement("p", { id: "stage-next", className: "dim", role: "status" }, "\u4E0B\u4E00\u5173\u672A\u540C\u6B65"), /* @__PURE__ */ React12.createElement("div", { className: "bar challenge-lineup-row" }, /* @__PURE__ */ React12.createElement("label", { className: "challenge-lineup-choice", htmlFor: "stage-challenge-lineup" }, "\u6311\u6218\u9635\u5BB9", /* @__PURE__ */ React12.createElement("select", { id: "stage-challenge-lineup" }, /* @__PURE__ */ React12.createElement("option", { value: "" }, "\u5F53\u524D\u6E38\u620F\u9635\u5BB9")))), /* @__PURE__ */ React12.createElement("div", { className: "bar" }, /* @__PURE__ */ React12.createElement("label", { htmlFor: "stage-failures" }, "\u6B21\u6570"), /* @__PURE__ */ React12.createElement(Input, { id: "stage-failures", "aria-label": "\u4E3B\u7EBF\u8FDE\u7EED\u5931\u8D25\u505C\u6B62\u6B21\u6570", className: "w-20", type: "number", min: "1", defaultValue: "3" }), /* @__PURE__ */ React12.createElement(Button, { id: "stage-start", disabled: true }, "\u5F00\u59CB\u624B\u52A8\u63A8\u5173"), /* @__PURE__ */ React12.createElement(Button, { id: "stage-stop", variant: "outline", disabled: true }, "\u505C\u6B62\u63A8\u5173"), /* @__PURE__ */ React12.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-mainline-auto" }, "\u914D\u7F6E\u968F\u6302\u673A\u6311\u6218")))), /* @__PURE__ */ React12.createElement(Card, { id: "manual-world-boss" }, /* @__PURE__ */ React12.createElement(CardHeader, { className: "trial-section-header" }, /* @__PURE__ */ React12.createElement(CardTitle, { className: "title-with-help" }, "\u4E16\u754C Boss \u624B\u52A8\u6311\u6218", /* @__PURE__ */ React12.createElement(HelpTip, { title: "\u4E16\u754C Boss \u4E34\u65F6\u9635\u5BB9" }, "\u4F7F\u7528\u9884\u8BBE\u65F6\uFF0C\u53EF\u4ECE\u7A7A\u95F2\u8230\u961F\u501F\u7528\u82F1\u96C4\u3002\u5148\u5B89\u6392\u4E92\u6362\uFF0C\u518D\u7528\u7A7A\u95F2\u82F1\u96C4\u8865\u4F4D\u3002\u76F8\u5173\u8230\u961F\u8FD4\u822A\u540E\u7EDF\u4E00\u6062\u590D\u51FA\u6218\u524D\u9635\u5BB9\u3002")), /* @__PURE__ */ React12.createElement("div", { className: "trial-header-actions" }, /* @__PURE__ */ React12.createElement(Button, { id: "world-boss-reports-open", variant: "outline", size: "sm", type: "button", "aria-haspopup": "dialog" }, "\u6218\u62A5\u660E\u7EC6"), /* @__PURE__ */ React12.createElement(Button, { id: "world-boss-refresh", variant: "outline", size: "sm", type: "button", "aria-label": "\u5237\u65B0\u4E16\u754C Boss \u72B6\u6001" }, "\u5237\u65B0"))), /* @__PURE__ */ React12.createElement(CardContent, null, /* @__PURE__ */ React12.createElement("div", { id: "world-boss-view", className: "progression-view", "aria-live": "polite" }))), /* @__PURE__ */ React12.createElement(Card, { id: "manual-pirate-hunt" }, /* @__PURE__ */ React12.createElement(CardHeader, { className: "trial-section-header" }, /* @__PURE__ */ React12.createElement(CardTitle, { className: "title-with-help" }, "\u6D77\u76D7\u9996\u6740", /* @__PURE__ */ React12.createElement(HelpTip, { title: "\u6D77\u76D7\u9996\u6740" }, "\u53EF\u5728\u6302\u673A\u7684\u4E16\u754C\u5206\u7EC4\u5F00\u542F\u968F\u6302\u673A\u63A8\u8FDB\u3002\u6218\u679C\u89C1\u8FD0\u884C\u65E5\u5FD7\u3002"))), /* @__PURE__ */ React12.createElement(CardContent, null, /* @__PURE__ */ React12.createElement("div", { className: "bar" }, /* @__PURE__ */ React12.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-pirate-hunt" }, "\u6302\u673A\u9996\u6740\u914D\u7F6E"), /* @__PURE__ */ React12.createElement(Button, { id: "pirate-advance-start", disabled: true }, "\u5F00\u59CB\u8FDE\u7EED\u63A8\u8FDB"), /* @__PURE__ */ React12.createElement(Button, { id: "pirate-advance-stop", variant: "outline", disabled: true }, "\u505C\u6B62\u63A8\u8FDB")), /* @__PURE__ */ React12.createElement("p", { id: "pirate-advance-state", role: "status", className: "dim" }, "\u8FDE\u7EED\u63A8\u8FDB\u5C1A\u672A\u5F00\u542F"))), /* @__PURE__ */ React12.createElement(Card, null, /* @__PURE__ */ React12.createElement(CardHeader, { className: "trial-section-header" }, /* @__PURE__ */ React12.createElement(CardTitle, { className: "title-with-help" }, "\u9650\u65F6\u82F1\u96C4\u526F\u672C", /* @__PURE__ */ React12.createElement(HelpTip, { title: "\u9650\u65F6\u82F1\u96C4\u526F\u672C" }, "\u6309\u670D\u52A1\u5668\u63A8\u9001\u52A8\u6001\u663E\u793A\u5F53\u524D\u5F00\u653E\u7684\u82F1\u96C4\u6D3B\u52A8\u526F\u672C\uFF08\u5982\u96FE\u9690\u5343\u4EE3\uFF09\uFF0C\u540C\u65F6\u5F00\u653E\u591A\u4E2A\u65F6\u5404\u81EA\u4E00\u884C\u3002\u8FDB\u5EA6\u53EA\u5728\u767B\u5F55\u6216\u670D\u52A1\u5668\u63A8\u9001\u65F6\u540C\u6B65\uFF1B\u81EA\u52A8\u6311\u6218\u9010\u5173\u63A8\u8FDB\uFF0C\u540C\u4E00\u5173\u8FDE\u7EED\u5931\u8D25\u8FBE\u201C\u6B21\u6570\u201D\u4E0A\u9650\u540E\u505C\u6B62\u3002\u6311\u6218\u7ED3\u679C\u672A\u77E5\u65F6\u505C\u6B62\u5E76\u7B49\u5F85\u8FDB\u5EA6\u540C\u6B65\uFF0C\u4E0D\u4F1A\u91CD\u53D1\u540C\u4E00\u5173\u3002")), /* @__PURE__ */ React12.createElement(Button, { id: "hero-raid-refresh", variant: "outline", size: "sm", "aria-label": "\u5237\u65B0\u9650\u65F6\u526F\u672C\u8FDB\u5EA6" }, "\u5237\u65B0")), /* @__PURE__ */ React12.createElement(CardContent, null, /* @__PURE__ */ React12.createElement("div", { className: "bar" }, /* @__PURE__ */ React12.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-hero-raid-auto" }, "\u914D\u7F6E\u9650\u65F6\u82F1\u96C4\u6D3B\u52A8"), /* @__PURE__ */ React12.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#activity-hub" }, "\u6D3B\u52A8\u76EE\u5F55")), /* @__PURE__ */ React12.createElement("div", { id: "hero-raid-view", className: "progression-view", "aria-live": "polite" }))), /* @__PURE__ */ React12.createElement(Card, null, /* @__PURE__ */ React12.createElement(CardHeader, { className: "trial-section-header trial-config-header" }, /* @__PURE__ */ React12.createElement(CardTitle, { className: "title-with-help" }, "\u8BD5\u70BC\u526F\u672C", /* @__PURE__ */ React12.createElement(HelpTip, { title: "\u8BD5\u70BC\u526F\u672C" }, "\u81EA\u52A8\u6311\u6218\u9010\u5173\u63A8\u8FDB\uFF0C\u6B21\u6570\u6307\u540C\u4E00\u5173\u8FDE\u7EED\u5931\u8D25\u540E\u7684\u505C\u6B62\u4E0A\u9650\u3002\u201C\u6311\u6218\u4E00\u6B21\u201D\u53EA\u6311\u6218\u4E0B\u4E00\u5173\u3002\u626B\u8361\u6389\u843D\u548C\u6B21\u6570\u89C4\u5219\u5728\u5404\u526F\u672C\u8BF4\u660E\u4E2D\u3002")), /* @__PURE__ */ React12.createElement("div", { className: "trial-header-actions" }, /* @__PURE__ */ React12.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-trial-auto" }, "\u914D\u7F6E\u8BD5\u70BC\u63A8\u5173"), /* @__PURE__ */ React12.createElement(Button, { type: "button", size: "sm", variant: "outline", "data-menu-route": "#config-group-daily-challenges" }, "\u914D\u7F6E\u8BD5\u70BC\u626B\u8361"), /* @__PURE__ */ React12.createElement(Button, { id: "trial-refresh", variant: "outline", size: "sm", "aria-label": "\u5237\u65B0\u8BD5\u70BC\u8FDB\u5EA6" }, "\u5237\u65B0"))), /* @__PURE__ */ React12.createElement(CardContent, null, /* @__PURE__ */ React12.createElement("div", { id: "trial-view", className: "progression-view", "aria-live": "polite" }))))
  );
}
export {
  accountPage,
  action,
  activityHubPage,
  chatPage,
  chrome,
  dailiesPage,
  dialogs,
  generalPage,
  giftCodesPage,
  guildPage,
  heroesPage,
  homelandPage,
  idlePanel,
  inventoryPage,
  journal,
  manualPage,
  overviewPage,
  seasonPage,
  settingsPage,
  snapPage,
  snowballPage,
  stagePanel,
  templates
};
