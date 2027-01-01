import { z } from 'zod';
import type { DocumentInfo, DocumentTrashEntry, DocumentView, FoundDocument } from '../../document/document.service';
import { MAX_DOCUMENT, MAX_DOCUMENT_TITLE } from '../../document/dto/document.dto';
import { defineTool, McpInputError, type McpTool, type McpToolContext } from '../mcp-tool';
import { documentTrashView, documentView, type Json } from '../mcp-views';
import { FILE_PAGE } from '../mcp.constants';
import { id, page } from './fields';

const ofWhat = {
  in: z.enum(['task', 'project', 'idea']).describe('What the document belongs to'),
  itemId: id('The task, project or idea it belongs to'),
};
const ofOne = { ...ofWhat, documentId: id('The document (see list_documents)') };
const title = z.string().trim().min(1).max(MAX_DOCUMENT_TITLE);
const content = z.string().max(MAX_DOCUMENT).describe('The whole text, in Markdown');
/** Ideas have routes of their own; a token limited to chosen projects may have a right to only one of the two. */
const area: ('nodes' | 'ideas')[] = ['nodes', 'ideas'];

const pathOf = (input: { in: 'task' | 'project' | 'idea'; itemId: number; documentId?: number }) =>
  `/${input.in === 'idea' ? 'ideas' : 'nodes'}/${input.itemId}/documents${input.documentId ? `/${input.documentId}` : ''}`;
const view = (doc: Json<DocumentInfo>, { timeZone, userId }: McpToolContext) => documentView(doc, timeZone, userId);

const listDocuments = defineTool({
  name: 'list_documents',
  title: 'List documents',
  area,
  description:
    'The documents (Markdown texts) of a task, project or idea, in their order, without the texts: get_document gives ' +
    'one. With `deleted` those in the trash instead.',
  input: z.strictObject({ ...ofWhat, deleted: z.literal(true).optional() }),
  run: async ({ deleted, ...item }, ctx) => {
    if (deleted) {
      const trash = await ctx.api.get<Json<DocumentTrashEntry>[]>(`${pathOf(item)}/trash`);
      return { ...item, deletedDocuments: trash.map((d) => documentTrashView(d, ctx.timeZone)) };
    }
    const docs = await ctx.api.get<Json<DocumentInfo>[]>(pathOf(item));
    return { ...item, documents: docs.map((d) => view(d, ctx)) };
  },
});

const searchDocuments = defineTool({
  name: 'search_documents',
  title: 'Search in documents',
  description: 'The ten best documents whose title or text has all the words, with what each belongs to.',
  input: z.strictObject({ search: z.string().trim().min(2).max(100) }),
  run: async ({ search }, { api }) => {
    const found = await api.get<{ documents: FoundDocument[]; moreDocuments: boolean }>('/search', { q: search });
    return {
      documents: found.documents.map((d) => ({
        id: d.id,
        title: d.title,
        excerpt: d.excerpt,
        in: d.node.type,
        itemId: d.node.id,
        itemTitle: d.node.title,
      })),
      more: found.moreDocuments,
    };
  },
});

const getDocument = defineTool({
  name: 'get_document',
  title: 'Read a document',
  area,
  description:
    `One document, ${FILE_PAGE} characters of its text per page. To change the text read all pages first and give ` +
    'update_document the `version`.',
  input: z.strictObject({ ...ofOne, page }),
  run: async ({ page: number, ...which }, ctx) => {
    const doc = await ctx.api.get<Json<DocumentView>>(pathOf(which));
    const start = (number - 1) * FILE_PAGE;
    return {
      ...view(doc, ctx),
      page: number,
      pages: Math.max(1, Math.ceil(doc.content.length / FILE_PAGE)),
      content: doc.content.slice(start, start + FILE_PAGE),
    };
  },
});

const createDocument = defineTool({
  name: 'create_document',
  title: 'Write a new document',
  area,
  description:
    'Add a document to a task, project or idea, as its last one. For a longer text that should stay with the item; ' +
    'a sentence or two belong in the description.',
  needs: 'add',
  input: z.strictObject({ ...ofWhat, title, content }),
  run: async ({ title, content, ...item }, ctx) =>
    view(await ctx.api.post<Json<DocumentView>>(pathOf(item), { title, content }), ctx),
});

const updateDocument = defineTool({
  name: 'update_document',
  title: 'Change a document',
  area,
  description:
    'Change the title or the text of a document. The text replaces the whole old one, which stays in the history. If ' +
    'someone changed it since `version`, nothing is saved: read it again and make the change in what is there now.',
  needs: 'write',
  destructive: true,
  input: z.strictObject({
    ...ofOne,
    title: title.optional(),
    content: content.optional(),
    version: z.int().min(1).optional().describe('Needed with content: the version you read'),
  }),
  run: async ({ title, content, version, ...which }, ctx) => {
    if (title === undefined && content === undefined) throw new McpInputError('Nothing to change');
    if (content !== undefined && version === undefined) throw new McpInputError('Give the version you read');
    return view(await ctx.api.put<Json<DocumentView>>(pathOf(which), { title, content, versionWas: version }), ctx);
  },
});

const moveDocument = defineTool({
  name: 'move_document',
  title: 'Reorder documents',
  area,
  description: "Change the place of a document among its item's documents, which is the same for everybody.",
  needs: 'write',
  idempotent: true,
  input: z.strictObject({
    ...ofOne,
    afterDocumentId: id('The document it goes right after').nullable().describe('null: first'),
  }),
  run: async ({ afterDocumentId, ...which }, ctx) => {
    const docs = await ctx.api.patch<Json<DocumentInfo>[]>(`${pathOf(which)}/order`, { afterId: afterDocumentId });
    return { documents: docs.map(({ id, title }) => ({ id, title })) };
  },
});

const deleteDocument = defineTool({
  name: 'delete_document',
  mayNeedApproval: true,
  title: 'Delete a document',
  area,
  description: 'Move a document to the trash, from where it can be restored for a limited time (restore_document).',
  needs: 'delete',
  destructive: true,
  input: z.strictObject(ofOne),
  run: async (which, { api }) => {
    await api.delete(pathOf(which));
    return { deleted: which.documentId };
  },
});

const restoreDocument = defineTool({
  name: 'restore_document',
  title: 'Restore a document',
  area,
  description: 'Take a document out of the trash (list_documents with `deleted`). It becomes the last one.',
  needs: 'delete',
  input: z.strictObject(ofOne),
  run: async (which, ctx) => view(await ctx.api.post<Json<DocumentView>>(`${pathOf(which)}/restore`, {}), ctx),
});

export const DOCUMENT_TOOLS: McpTool[] = [
  listDocuments,
  searchDocuments,
  getDocument,
  createDocument,
  updateDocument,
  moveDocument,
  deleteDocument,
  restoreDocument,
];
