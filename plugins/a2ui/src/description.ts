import { CATALOG_ID } from './check.ts'

export const EXAMPLE_MESSAGES = [
  {
    version: '1.0',
    createSurface: {
      surfaceId: 'prefs',
      catalogId: CATALOG_ID,
      components: [
        { id: 'root', component: 'Card', child: 'col' },
        { id: 'col', component: 'Column', children: ['title', 'pick', 'note', 'send'] },
        { id: 'title', component: 'Text', text: 'Which option do you prefer?' },
        {
          id: 'pick',
          component: 'ChoicePicker',
          label: 'Option',
          variant: 'mutuallyExclusive',
          options: [{ label: 'Fast', value: 'fast' }, { label: 'Cheap', value: 'cheap' }],
          value: { '@path': '/choice' },
        },
        { id: 'note', component: 'TextField', label: 'Anything to add?', value: { '@path': '/note' } },
        { id: 'sendLabel', component: 'Text', text: 'Send' },
        { id: 'send', component: 'Button', variant: 'primary', child: 'sendLabel', action: { event: { name: 'preference', context: { choice: { '@path': '/choice' }, note: { '@path': '/note' } } } } },
      ],
      dataModel: { choice: [], note: '' },
    },
  },
]

export const SHOW_UI_DESCRIPTION = `Show the user an interactive UI inside the Mishu transcript, declared as A2UI v1.0 JSON with the basic catalog. Use it when a form, a choice list or a card serves the user better than prose. It returns at once; do not wait for the user.

Input: {"messages": [...], "placement": "inline" | "panel" (optional, default "inline")}. Every message is {"version":"1.0", <one key>: {...}}. Keys:
- createSurface {surfaceId, catalogId:"${CATALOG_ID}", components?, dataModel?, sendDataModel?}: shows a new surface. surfaceId must be new in this session. components (array) and dataModel (object) may be given inline.
- updateComponents {surfaceId, components:[...]}: adds or replaces components by id. A flat list; one component has id "root".
- updateDataModel {surfaceId, path?, value}: path is a JSON Pointer such as "/choice" (default "/"); omit value to delete.
- deleteSurface {surfaceId}.
One call may hold several messages for one or more surfaces. An invalid call shows nothing and returns an error that names the JSON pointer of the fault; fix it and call again. callRendererFunction is not supported.

Placement: it applies to every surface this call creates with createSurface, and is kept for the life of the surface. Use "panel" for documents and long or reference content (study guides, reports, multi-tab layouts, anything the user reads or comes back to): the user sees one compact artifact card in the transcript and the surface opens in the side panel, like a document beside the chat. Use "inline" (the default) for short forms and questions that need an answer, so the answer sits in the conversation. Later updateComponents and updateDataModel follow the surface where it is.

Components, each {"id", "component", ...props}. A child is a component id; children is an id array or {"componentId","path"} to repeat a template per list item:
- Text {text, variant: caption|body}. text is Markdown.
- Image {url, description, fit, variant: icon|avatar|smallFeature|mediumFeature|largeFeature|header}. Video {url, posterUrl}. AudioPlayer {url, description}. Icon {name}.
- Row {children, justify, align}. Column {children, justify, align}. List {children, direction: vertical|horizontal, align}. Card {child}. Divider {axis}.
- Tabs {tabs:[{title, child}]}. Modal {trigger, content} (trigger and content are ids).
- Button {child (a Text id), variant: default|primary|borderless, action}.
- TextField {label, value, placeholder, variant: shortText|longText|number|obscured}.
- CheckBox {label, value (boolean)}. Slider {label, min, max, value, steps}. DateTimeInput {label, value, enableDate, enableTime}.
- ChoicePicker {label, options:[{label, value}], value (string list), variant: mutuallyExclusive|multipleSelection, displayStyle: checkbox|chips, filterable}.
Any input accepts "@checks":[{"condition": <function call>, "message"}] that disable a Button until true.

Data binding: any property that holds a string, number, boolean or list may be a literal or {"@path":"/pointer"} into the surface's data model. Inputs write the user's values back to their path. Functions are {"@call":"name","args":{...}}: required, regex, length, numeric, email, and, or, not (validation); formatString (use "\${/path}" placeholders, there is no "+"), formatNumber, formatCurrency, formatDate, pluralize, openUrl.

Actions: a Button's action is {"event":{"name":"<action name>","context":{"key": literal or {"@path":"/x"}}}}. When the user presses it, Mishu sends you a user message that starts "The user acted on the interactive UI you showed with show_ui." with a fenced json block {name, surfaceId, sourceComponentId, context}, the context values already resolved. The surface stays shown; answer the action, and update the surface with updateComponents or updateDataModel, or remove it with deleteSurface. Use a fresh surfaceId for each new question.

Example input:
${JSON.stringify({ messages: EXAMPLE_MESSAGES })}`
