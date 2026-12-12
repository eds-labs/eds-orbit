import type {
  DashboardLayout,
  DashboardSection,
} from "../../../../../packages/studio/src/dashboard";

export function findDashboardWidget(
  layout: DashboardLayout,
  instanceId: string,
) {
  for (const section of layout.sections) {
    const index = section.widgets.findIndex(({ id }) => id === instanceId);
    if (index >= 0) return { section, index, widget: section.widgets[index] };
  }
}

/** Move into a section at a reading-order index. Empty sections are drop targets. */
export function moveDashboardWidget(
  layout: DashboardLayout,
  instanceId: string,
  sectionId: string,
  toIndex: number,
): DashboardLayout {
  const found = findDashboardWidget(layout, instanceId);
  const target = layout.sections.find(({ id }) => id === sectionId);
  if (!found || !target) return layout;
  const index = Math.max(0, Math.min(toIndex, target.widgets.length));
  if (found.section === target && found.index === index) return layout;
  return {
    ...layout,
    sections: layout.sections.map((section) => {
      if (section !== found.section && section !== target) return section;
      const widgets = section.widgets.filter(({ id }) => id !== instanceId);
      if (section === target) widgets.splice(index, 0, found.widget);
      return { ...section, widgets };
    }),
  };
}

export function editDashboardSection(
  layout: DashboardLayout,
  sectionId: string,
  update: (section: DashboardSection) => DashboardSection,
): DashboardLayout {
  return {
    ...layout,
    sections: layout.sections.map((section) =>
      section.id === sectionId ? update(section) : section,
    ),
  };
}

export function moveDashboardSection(
  layout: DashboardLayout,
  sectionId: string,
  offset: number,
): DashboardLayout {
  const from = layout.sections.findIndex(({ id }) => id === sectionId);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= layout.sections.length) return layout;
  const sections = [...layout.sections];
  const [section] = sections.splice(from, 1);
  sections.splice(to, 0, section);
  return { ...layout, sections };
}

export function removeDashboardSection(
  layout: DashboardLayout,
  sectionId: string,
): DashboardLayout {
  const index = layout.sections.findIndex(({ id }) => id === sectionId);
  if (index < 0) return layout;
  const section = layout.sections[index];
  const next = layout.sections[index + 1] ?? layout.sections[index - 1];
  if (section.widgets.length && !next) return layout;
  return {
    ...layout,
    sections: layout.sections.flatMap((entry) => {
      if (entry === section) return [];
      if (entry !== next || !section.widgets.length) return [entry];
      return [
        {
          ...entry,
          widgets: layout.sections[index + 1]
            ? [...section.widgets, ...entry.widgets]
            : [...entry.widgets, ...section.widgets],
        },
      ];
    }),
  };
}
