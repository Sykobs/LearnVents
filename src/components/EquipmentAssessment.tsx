import { useState } from 'react';
import type { EquipmentAssessmentKind, EquipmentAssessmentResult, EquipmentIntervention } from '../engine/equipmentFaults';

const assessments = [
  ['auscultation', 'Auscultate'],
  ['circuit', 'Inspect circuit'],
  ['tube', 'Assess ETT'],
  ['cuff', 'Assess cuff'],
] as const;
const interventions: Record<EquipmentIntervention, { label: string; status: string }> = {
  suction: { label: 'Suction ETT', status: 'Suction started. Reassess after a few simulated seconds.' },
  'correct-kink': { label: 'Straighten ETT', status: 'Tube straightened.' },
  reconnect: { label: 'Reconnect circuit', status: 'Patient connector secured.' },
  'seal-cuff': { label: 'Address cuff seal', status: 'Cuff seal restored.' },
  'seal-circuit': { label: 'Address circuit leak', status: 'Circuit leak sealed.' },
};

export function EquipmentAssessment({ assess, intervene, disabled }: {
  assess: (kind: EquipmentAssessmentKind) => EquipmentAssessmentResult | null;
  intervene: (action: EquipmentIntervention) => void;
  disabled: boolean;
}) {
  const [selected, setSelected] = useState<EquipmentAssessmentKind | null>(null);
  const [result, setResult] = useState<EquipmentAssessmentResult | null>(null);
  const [notice, setNotice] = useState('');
  return <section className="measurements-panel equipment-assessment" aria-labelledby="assessment-title">
    <div className="section-heading"><h2 id="assessment-title">Equipment assessment</h2></div>
    <div className="equipment-assessment-actions">
      {assessments.map(([kind, label]) => <button key={kind} type="button" className="button button-secondary"
        aria-pressed={selected === kind} onClick={() => { setSelected(kind); setResult(assess(kind)); setNotice(''); }}>{label}</button>)}
    </div>
    {result || notice ? <div className="equipment-assessment-result">
      <div role="status">
        {notice ? <p>{notice}</p> : null}
        {result ? <p>{result.finding}</p> : null}
      </div>
      {result?.interventions?.length && !disabled ? (
        <div className="equipment-assessment-actions">
          {result.interventions.map((action) => <button key={action} type="button" className="button button-secondary"
            onClick={() => {
              intervene(action);
              setNotice(interventions[action].status);
              setResult(action === 'suction' || selected === null ? null : assess(selected));
            }}>{interventions[action].label}</button>)}
        </div>
      ) : null}
    </div> : null}
  </section>;
}
