import { Eye, EyeOff } from 'lucide-react';
import { useFinancialValues } from '../lib/valueVisibility';
import { Button } from './ui/button';

const ICON = 'absolute h-[18px] w-[18px] transition-[opacity,scale] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none';

export function ValueVisibilityButton() {
  const { valuesHidden, setValuesHidden } = useFinancialValues();
  const label = valuesHidden ? 'Show financial values' : 'Hide financial values';
  return (
    <Button type="button" aria-label={label} title={label} onClick={() => setValuesHidden(!valuesHidden)}
      className="press relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-card">
      {/* Eye and crossed eye crossfade, like the Accounts edit toggle. */}
      <Eye aria-hidden="true" className={`${ICON} ${valuesHidden ? 'scale-50 opacity-0' : ''}`} />
      <EyeOff aria-hidden="true" className={`${ICON} ${valuesHidden ? '' : 'scale-50 opacity-0'}`} />
    </Button>
  );
}
