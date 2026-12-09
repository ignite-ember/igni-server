import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'

import client from '../../../api/client'
import { formRefusalOf } from '../../../api/refusal'
import type { AuthMethodInfo, ConnectionCheck, ModelTestResult, PinnedNode, PinnedNodeInput } from '../../../types'
import { Banner } from '../../../ui/Banner'
import { Button } from '../../../ui/Button'
import { DetailSection } from '../../../ui/DetailSection'
import { Field } from '../../../ui/Field'
import { Icon } from '../../../ui/Icon'
import { TextInput } from '../../../ui/inputs'
import { useToast } from '../../../ui/useToast'
import { countOf } from '../../../utils/plural'
import { defaultAuth } from '../auth'
import { credentialsField, type FieldErrors, refusalField } from '../fieldErrors'
import { connectionPath, INFERENCE_STATUS_KEY } from '../fleet'
import {
  connectionDraftOf,
  EMPTY_DRAFT,
  INHERITED,
  type ModelSettingsDraft,
  type NodeDraft,
  modelRowProblem,
  modelSettingsFor,
  withModelSetting,
} from '../nodeDraft'
import { OVERVIEW_KEY } from '../useOverviewOrgs'
import { useViewedOrg } from '../useViewedOrg'
import { AccessFields } from './AccessFields'
import { CheckOutcome } from './CheckOutcome'
import { checkProblems, credentialsWord, missingFields, modelsModeOf } from './connectionTest'
import {
  type AddedModel,
  chosenModels,
  modelIdsOf,
  nameFromId,
  nameOf,
  newRow,
  orderedListing,
  renamedSettings,
  rowProblem,
  selectionAfter,
  untested,
} from './modelChoice'
import { ModelSettingsStep } from './ModelSettingsStep'
import { ModelsStep } from './ModelsStep'
import { NAME_PATTERN, type Provider, suggestedName } from './providers'
import '../inference.css'

const DRAFT_TEST = '/portal/inference/nodes/draft/test'
const DRAFT_MODEL_TEST = '/portal/inference/nodes/draft/models/test'

/**
 * Steps two to four of adding a connection, opening in order: where it is
 * and how igni signs in, tested against the provider; its models, ticked in
 * what the provider listed or added one by one and tested, each with the
 * settings it takes for itself; its name. A key the provider refused is
 * never saved. Changing anything the test used clears its answer, so what
 * is added is always what was tested.
 */
export function NewConnectionForm({ provider, methods, back }: { provider: Provider; methods: AuthMethodInfo[]; back: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const org = useViewedOrg()
  const [draft, setDraft] = useState<NodeDraft>(() => ({
    ...EMPTY_DRAFT,
    kind: provider.kind,
    baseUrl: provider.baseUrl ?? '',
    auth: defaultAuth(methods),
  }))
  const [errors, setErrors] = useState<FieldErrors>({})
  const [general, setGeneral] = useState<string | null>(null)
  const [check, setCheck] = useState<ConnectionCheck | null>(null)
  const [addedAnyway, setAddedAnyway] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [rows, setRows] = useState<AddedModel[]>([])
  const [settings, setSettings] = useState<Record<string, ModelSettingsDraft>>({})
  const [name, setName] = useState('')
  const [nameEdited, setNameEdited] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  // Bumped whenever what a test used changes, so an answer to an older draft is dropped.
  const generation = useRef(0)

  const method = methods.find((m) => m.method === draft.auth.method)
  const mode = modelsModeOf(check, addedAnyway)
  const listed = check?.listing === 'listed' ? orderedListing(draft.kind, check.models) : []

  function edit(change: Partial<NodeDraft>) {
    generation.current += 1
    setDraft((current) => ({ ...current, ...change }))
    setCheck(null)
    setAddedAnyway(false)
    setErrors({})
    setGeneral(null)
    setRows((current) => current.map(untested))
  }

  const test = useMutation({
    mutationFn: (sent: { at: number }) =>
      client.post<ConnectionCheck>(DRAFT_TEST, connectionDraftOf(draft, method)).then((r) => ({ at: sent.at, check: r.data })),
    onSuccess: ({ at, check: answer }) => {
      if (at !== generation.current) return
      const found = checkProblems(answer, provider, draft, method)
      setCheck(answer)
      setErrors(found.errors)
      setGeneral(found.general)
      const ordered = answer.listing === 'listed' ? orderedListing(draft.kind, answer.models) : []
      setSelected((previous) => selectionAfter(previous, provider.id, ordered))
      // A listing replaces the empty row an earlier, unlisted answer left; rows with an ID stay.
      if (answer.listing === 'listed') setRows((current) => current.filter((r) => r.providerId.trim()))
      else setRows((current) => (current.length > 0 ? current : [newRow()]))
      if (!nameEdited) setName(suggestedName(provider, draft))
    },
    onError: (err, { at }) => {
      if (at !== generation.current) return
      const message = formRefusalOf(err, 'The test could not be run. Try again.')
      const field = refusalField(message, draft.kind, !provider.baseUrl)
      if (field) setErrors({ [field]: message })
      else setGeneral(message)
    },
  })

  function runTest() {
    const missing = missingFields(provider, draft, method)
    setErrors(missing)
    setGeneral(null)
    if (Object.keys(missing).length > 0) return
    test.mutate({ at: generation.current })
  }

  function changeRow(next: AddedModel) {
    const before = rows.find((row) => row.key === next.key)
    setRows((current) => current.map((row) => (row.key === next.key ? next : row)))
    // The settings follow the model when the name igni asks for it changes.
    if (before) setSettings((current) => renamedSettings(current, nameOf(before), nameOf(next)))
  }

  async function testRow(key: string) {
    const row = rows.find((r) => r.key === key)
    if (!row) return
    const at = generation.current
    const id = row.providerId.trim()
    setRows((current) => current.map((r) => (r.key === key ? { ...r, testing: true } : r)))
    let result: ModelTestResult
    try {
      result = (await client.post<ModelTestResult>(DRAFT_MODEL_TEST, { ...connectionDraftOf(draft, method), model: id })).data
    } catch (err) {
      result = { model: id, outcome: 'other', latency_ms: null, status_code: null, message: formRefusalOf(err, 'The test could not be run.') }
    }
    setRows((current) =>
      current.map((r) => {
        if (r.key !== key) return r
        // A test of another ID, or with credentials that changed since, says nothing about this one.
        if (at !== generation.current || r.providerId.trim() !== id) return { ...r, testing: false }
        return { ...r, testing: false, test: result, addAnyway: false }
      }),
    )
    if (result.outcome === 'bad_credentials' && at === generation.current) {
      setErrors((current) => ({
        ...current,
        [credentialsField(draft.kind, method)]: `The provider refused these credentials when a model was tested. Check ${credentialsWord(draft, method)} and test again.`,
      }))
    }
  }

  const add = useMutation({
    mutationFn: (body: PinnedNodeInput) => client.post<PinnedNode>('/portal/inference/nodes', body).then((r) => r.data),
    onMutate: () => setSubmitError(null),
    onSuccess: (node, body) => {
      void queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
      void queryClient.invalidateQueries({ queryKey: OVERVIEW_KEY })
      toast({
        title: `${addedAnyway ? 'Added' : 'Connected'} · ${countOf(body.models.length, 'model')} on`,
        body: addedAnyway ? `${body.node_id} shows as failed until it answers.` : `${body.node_id} is ready. Open a model to set its limits.`,
      })
      navigate(org.link(`${connectionPath(node.node_id)}?tab=models`), { replace: true })
    },
    onError: (err) => {
      const message = formRefusalOf(err, 'The connection was not added. Try again.')
      if (/already has a connection called|node_id/i.test(message)) setNameError(message)
      else {
        const field = refusalField(message, draft.kind, !provider.baseUrl)
        if (field) setErrors((current) => ({ ...current, [field]: message }))
        else setSubmitError(message)
      }
    },
  })

  const models = chosenModels(listed, selected, rows)
  const names = models.map((m) => m.name)
  const takenByAnother = (row: AddedModel) => (candidate: string) => {
    const own = row.name.trim() || nameFromId(row.providerId)
    return names.filter((n) => n === candidate).length > (own === candidate ? 1 : 0)
  }
  const problemOf = (row: AddedModel) => {
    const problem = rowProblem(row, takenByAnother(row))
    // An own server added before it is up cannot answer a test; adding it anyway covers its models.
    return addedAnyway && problem?.anyway ? null : problem
  }

  function submit() {
    setTried(true)
    const refused = rows.some((r) => r.test?.outcome === 'bad_credentials')
    const rowsBlocked = rows.some((r) => problemOf(r) !== null)
    const modelsMissing = models.length === 0 ? 'Choose at least one model, or nothing will be sent to this connection.' : null
    const settingsRefused = models.map((m) => modelRowProblem(m.name, settings[m.name] ?? INHERITED, draft.maxConcurrent)).find((p) => p !== null) ?? null
    const trimmed = name.trim()
    const badName = !trimmed
      ? 'Give the connection a name.'
      : NAME_PATTERN.test(trimmed)
        ? null
        : 'Use only letters, digits, dots, dashes and underscores.'
    setModelsError(modelsMissing)
    setNameError(badName)
    if (refused || rowsBlocked || modelsMissing || settingsRefused || badName) {
      window.setTimeout(() => document.querySelector('.new-connection [role="alert"]')?.scrollIntoView?.({ block: 'center' }), 0)
      return
    }
    add.mutate({
      node_id: trimmed,
      ...connectionDraftOf(draft, method),
      models: names,
      model_ids: modelIdsOf(models),
      model_settings: modelSettingsFor(names, settings),
      ...(check?.listing === 'listed' ? { discovered_models: listed.map((m) => m.id), detected_limits: check.detected } : {}),
      ...(org.orgId ? { org_id: org.orgId } : {}),
    })
  }

  return (
    <form
      className="new-connection form-stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <DetailSection title="Address and sign-in" description="Where it is and how igni signs in. Test it to see its models.">
        <div
          className="form-stack"
          onKeyDown={(e) => {
            // Enter in a field tests the connection rather than adding it.
            if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
              e.preventDefault()
              runTest()
            }
          }}
        >
          <AccessFields provider={provider} draft={draft} methods={methods} errors={errors} onChange={edit} />
        </div>
        <div className="connection-test">
          <Button onClick={runTest} busy={test.isPending} icon={<Icon name="plug" />}>
            Test connection
          </Button>
          {check && !test.isPending && (
            <CheckOutcome check={check} provider={provider} addedAnyway={addedAnyway} onAddAnyway={() => {
                setAddedAnyway(true)
                setErrors({})
                setGeneral(null)
              }} />
          )}
        </div>
        {general && (
          <p className="ui-error" role="alert">
            {general}
          </p>
        )}
      </DetailSection>

      {mode && (
        <ModelsStep
          mode={mode}
          provider={provider}
          kind={draft.kind}
          check={check}
          listed={listed}
          selected={selected}
          onSelect={(next) => {
            setSelected(next)
            setModelsError(null)
          }}
          rows={rows}
          onAddRow={() => setRows((current) => [...current, newRow()])}
          onChangeRow={(row) => {
            changeRow(row)
            setModelsError(null)
          }}
          onRemoveRow={(key) => setRows((current) => current.filter((r) => r.key !== key))}
          onTestRow={(key) => void testRow(key)}
          problemOf={(row) => (tried ? problemOf(row) : null)}
          error={modelsError}
          untestable={addedAnyway}
        />
      )}

      {mode && (
        <ModelSettingsStep
          kind={draft.kind}
          models={names}
          settings={settings}
          onChange={(model, change) => setSettings((current) => withModelSetting(current, model, change))}
          maxConcurrent={draft.maxConcurrent}
          showProblems={tried}
        />
      )}

      {mode && (
        <DetailSection title="Name">
          <Field label="Name" hint="Shown on its card. Letters, digits, dots, dashes and underscores." error={nameError}>
            <TextInput
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setNameEdited(true)
                setNameError(null)
              }}
            />
          </Field>
          {submitError && <Banner title="The connection was not added">{submitError}</Banner>}
          <div className="form-actions">
            <Link className="button button--secondary button--md" to={back}>
              Cancel
            </Link>
            <Button type="submit" variant="primary" busy={add.isPending}>
              Add connection
            </Button>
          </div>
        </DetailSection>
      )}
    </form>
  )
}
