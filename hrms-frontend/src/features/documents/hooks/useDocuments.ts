import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { documentApi } from '../api/documentApi';
import type { MultiDocChatMessage } from '../api/documentApi';

export const useDocuments = (keyword?: string, categoryId?: string | null) => {
  return useQuery({
    queryKey: ['documents', keyword, categoryId],
    queryFn: () => documentApi.getDocuments(keyword, categoryId),
  });
};

export const useCreateDocument = () => {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: documentApi.createDocument,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
  });
};

export const useViewDocument = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: documentApi.viewDocument,
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
  });
};

export const useAskAIDocument = () => {
  return useMutation({
    mutationFn: ({ id, question, history }: { id: string; question: string; history?: any[] }) => documentApi.askAIDocument(id, question, history),
  });
};

export const useMultiDocAISession = (sessionScopeKey?: string) => {
  return useQuery({
    queryKey: ['multi-doc-ai-session', sessionScopeKey],
    queryFn: () => documentApi.getMultiDocAISession(),
    enabled: Boolean(sessionScopeKey),
    staleTime: 30_000,
  });
};

export const useSaveMultiDocAISelection = () => {
  return useMutation({
    mutationFn: (documentIds: string[]) => documentApi.saveMultiDocAISelection(documentIds),
  });
};

export const useAskAIMultiDocuments = () => {
  return useMutation({
    mutationFn: ({
      documentIds,
      question,
      history,
    }: {
      documentIds: string[];
      question: string;
      history?: MultiDocChatMessage[];
    }) => documentApi.askAIMultiDocuments(documentIds, question, history),
  });
};

export const useClearMultiDocAISession = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (keepSelection?: boolean) => documentApi.clearMultiDocAISession(keepSelection),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['multi-doc-ai-session'] });
    },
  });
};

export const useDeleteDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => documentApi.deleteDocument(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
  });
};
