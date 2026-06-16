import {
  createSalaryComponent,
  type SalaryComponentFormValues,
  type SalaryComponentType,
} from "../../../types/salaryStructure";
import SalaryComponentRow from "./SalaryComponentRow";

type QuickAddItem = {
  label: string;
  component: Partial<SalaryComponentFormValues>;
};

type SalaryComponentBuilderProps = {
  title: string;
  description: string;
  componentType: SalaryComponentType;
  components: SalaryComponentFormValues[];
  errors: Record<string, string>;
  readOnly?: boolean;
  quickAddItems: QuickAddItem[];
  onChange: (components: SalaryComponentFormValues[]) => void;
};

function nextOrder(components: SalaryComponentFormValues[], componentType: SalaryComponentType): number {
  const existing = components
    .filter((component) => component.component_type === componentType)
    .map((component) => Number(component.display_order || 0));
  const base = componentType === "earning" ? 1 : componentType === "deduction" ? 101 : 201;
  return Math.max(base - 1, ...existing) + 1;
}

export default function SalaryComponentBuilder({
  title,
  description,
  componentType,
  components,
  errors,
  readOnly = false,
  quickAddItems,
  onChange,
}: SalaryComponentBuilderProps) {
  const visible = components
    .map((component, index) => ({ component, index }))
    .filter((item) => item.component.component_type === componentType);

  const addComponent = (overrides: Partial<SalaryComponentFormValues> = {}) => {
    const created = createSalaryComponent(componentType, nextOrder(components, componentType), overrides);
    onChange([...components, created]);
  };

  const updateComponent = (index: number, patch: Partial<SalaryComponentFormValues>) => {
    onChange(components.map((component, itemIndex) => (itemIndex === index ? { ...component, ...patch } : component)));
  };

  const removeComponent = (index: number) => {
    onChange(components.filter((_, itemIndex) => itemIndex !== index));
  };

  const duplicateComponent = (index: number) => {
    const source = components[index];
    if (!source) return;
    const duplicated = {
      ...source,
      component_name: `${source.component_name || "Component"} Copy`,
      component_code: source.component_code ? `${source.component_code}_COPY` : "",
      display_order: String(nextOrder(components, source.component_type)),
    };
    onChange([...components, duplicated]);
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-sm font-semibold text-slate-900">{title}</p>
          <p className="mt-1 text-xs text-slate-500">{description}</p>
          {errors.components && <p className="mt-2 text-[11px] text-red-600">{errors.components}</p>}
        </div>
        {!readOnly && (
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => addComponent()}
              className="h-8 rounded-lg bg-slate-900 px-2.5 text-[11px] font-semibold text-white hover:bg-slate-800"
            >
              Add Component
            </button>
            {quickAddItems.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => addComponent(item.component)}
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 space-y-3">
        {visible.length ? (
          visible.map(({ component, index }) => (
            <SalaryComponentRow
              key={`${component.component_type}-${index}-${component.component_code}`}
              component={component}
              index={index}
              readOnly={readOnly}
              errors={errors}
              onChange={updateComponent}
              onRemove={removeComponent}
              onDuplicate={duplicateComponent}
            />
          ))
        ) : (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-center text-xs text-slate-500">
            No {title.toLowerCase()} configured yet.
          </div>
        )}
      </div>
    </section>
  );
}
