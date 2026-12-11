import { createFolderRoute } from '@/lib/folder-route';

const route = createFolderRoute('general');

export const generateMetadata = route.generateMetadata;
export default route.Page;
