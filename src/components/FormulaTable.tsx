import { useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { useFormula } from '../context/FormulaContext'
import { allocateWithCaps, applyManualMl, computeFormulaShares } from '../data/formulaEngine'
import { evaluateFormulaCompliance, type ComplianceLevel } from '../data/ifraCompliance'
import './FormulaTable.css'

const STATUS_ICON: Record<ComplianceLevel, string> = {
  ok: '✓',
  warning: '⚠',
  violation: '⛔',
}

const formatValue = (value: number, decimals: number) =>
  Number(value.toFixed(decimals)).toString()

function QuantityInput({
  value,
  unit,
  label,
  decimals,
  disabled,
  onCommit,
}: {
  value: number
  unit: string
  label: string
  decimals: number
  disabled: boolean
  onCommit: (value: number) => void
}) {
  const format = (v: number) => formatValue(v, decimals)
  const [draft, setDraft] = useState(() => format(value))
  const [lastValue, setLastValue] = useState(value)
  const skipBlurCommit = useRef(false)

  if (value !== lastValue) {
    setLastValue(value)
    setDraft(format(value))
  }

  function commit() {
    const parsed = Number(draft.replace(',', '.'))
    if (!Number.isFinite(parsed)) {
      setDraft(format(value))
      return
    }
    onCommit(parsed)
  }

  function blurWithoutCommit() {
    skipBlurCommit.current = true
    setDraft(format(value))
  }

  return (
    <span className="formula-ml-input">
      <input
        type="text"
        inputMode="decimal"
        value={draft}
        disabled={disabled}
        aria-label={label}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (skipBlurCommit.current) {
            skipBlurCommit.current = false
            return
          }
          commit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
            skipBlurCommit.current = true
            e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            blurWithoutCommit()
            e.currentTarget.blur()
          }
        }}
      />
      <span className="formula-ml-unit">{unit}</span>
    </span>
  )
}

export default function FormulaTable() {
  const {
    favorites,
    facets,
    adjustments,
    catalog,
    totalVolumeMl,
    manualMl,
    setManualMl,
    isLocked,
  } = useFormula()

  const computedShares = computeFormulaShares(favorites, facets, adjustments, catalog)
  const shares = applyManualMl(computedShares, manualMl, totalVolumeMl)

  const total = shares.reduce((sum, s) => sum + s.percent, 0)
  const compliance = evaluateFormulaCompliance(shares)

  // Les quantités sont saisies en % ou en ‰ (parties sur 1000) ; l'état interne
  // reste en ml, proportionnel au volume total.
  function setPercent(index: number, percent: number) {
    setMl(index, (percent / 100) * totalVolumeMl)
  }

  function setMl(index: number, raw: number) {
    if (totalVolumeMl <= 0) return

    const edited = shares[index]
    if (!edited) return

    const capMl =
      edited.ifraLimitPercent === null
        ? totalVolumeMl
        : (edited.ifraLimitPercent / 100) * totalVolumeMl
    const target = Math.min(Math.max(raw, 0), capMl)
    const remaining = Math.max(totalVolumeMl - target, 0)

    const others = shares.filter((_, i) => i !== index)
    const weights = others.map((share) => {
      const ml = manualMl?.[share.material.id] ?? (share.percent / 100) * totalVolumeMl
      return Math.max(ml, 0.0001)
    })
    const caps = others.map((share) =>
      share.ifraLimitPercent === null
        ? null
        : (share.ifraLimitPercent / 100) * totalVolumeMl,
    )
    const allocation = allocateWithCaps(weights, caps, remaining)

    const next: Record<string, number> = { [edited.material.id]: target }
    others.forEach((share, i) => {
      next[share.material.id] = allocation.shares[i]
    })
    setManualMl(next)
  }

  return (
    <div className="formula-table-wrapper">
      <div className="formula-table-head">
        <h3 className="formula-table-title">Formule indicative</h3>
        {manualMl && !isLocked && (
          <button
            type="button"
            className="formula-table-reset"
            onClick={() => setManualMl(null)}
            title="Revenir à la répartition automatique du moteur"
          >
            <RotateCcw size={12} />
            Recalculer auto
          </button>
        )}
      </div>
      {shares.length === 0 ? (
        <p className="formula-table-empty">
          Ajoutez des matières premières favorites pour générer la formule.
        </p>
      ) : (
        <>
          {manualMl && !isLocked && (
            <p className="formula-table-hint">
              Répartition manuelle : les quantités (% ou ‰) sont éditables, le reste de la
              formule se rééquilibre. Entrée pour valider.
            </p>
          )}
          {(compliance.bannedCount > 0 || compliance.overlappingAllergens.length > 0) && (
            <div className="formula-compliance-banner formula-compliance-banner-error">
              {compliance.bannedCount > 0 && (
                <p>
                  ⛔ {compliance.bannedCount} matière(s) interdite(s) en Cat.4 ont été
                  automatiquement exclues de la formule.
                </p>
              )}
              {compliance.overlappingAllergens.length > 0 && (
                <p>
                  ⚠ Cumul d'allergènes entre plusieurs matières :{' '}
                  {compliance.overlappingAllergens.join(', ')}.
                </p>
              )}
            </div>
          )}
          {compliance.bannedCount === 0 &&
            (compliance.cappedCount > 0 || compliance.allergenCount > 0) && (
              <div className="formula-compliance-banner formula-compliance-banner-warning">
                {compliance.cappedCount > 0 && (
                  <p>
                    ⚠ {compliance.cappedCount} matière(s) ont été automatiquement
                    plafonnées pour respecter leur limite IFRA Cat.4 ; le reste de la
                    formule a été redistribué sur les autres matières.
                  </p>
                )}
                {compliance.allergenCount > 0 && (
                  <p>
                    ⚠ {compliance.allergenCount} matière(s) contiennent un allergène UE
                    déclarable.
                  </p>
                )}
              </div>
            )}

          <table className="formula-table">
            <thead>
              <tr>
                <th>Matière première</th>
                <th>%</th>
                <th>‰</th>
                <th>Conformité</th>
              </tr>
            </thead>
            <tbody>
              {compliance.materials.map(({ share, level, messages }, index) => {
                const banned = share.ifraLimitPercent === 0
                return (
                  <tr key={share.material.id} className={`formula-row-${level}`}>
                    <td>{share.material.name}</td>
                    <td>
                      <QuantityInput
                        value={share.percent}
                        unit="%"
                        label="Quantité en %"
                        decimals={2}
                        disabled={banned || isLocked}
                        onCommit={(next) => setPercent(index, next)}
                      />
                    </td>
                    <td>
                      <QuantityInput
                        value={share.percent * 10}
                        unit="‰"
                        label="Quantité en parties pour 1000"
                        decimals={1}
                        disabled={banned || isLocked}
                        onCommit={(next) => setPercent(index, next / 10)}
                      />
                    </td>
                    <td>
                      <span
                        className={`formula-status formula-status-${level}`}
                        title={messages.join(' ') || 'Aucune alerte connue.'}
                      >
                        {STATUS_ICON[level]}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td>{total.toFixed(1)}</td>
                <td>{(total * 10).toFixed(0)}</td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </>
      )}
    </div>
  )
}
