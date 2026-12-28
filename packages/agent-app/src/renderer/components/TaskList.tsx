/**
 * Tasks, laid out like Paperclip's (#193, #122): New task and search on the left; List/Board, Filter, Sort and Group on
 * the right. The list nests subtasks under their parent (collapsible) and is virtualised; the board has a column per
 * status and moves a card by dragging it. Used by every project's Tasks tab and by the app-wide Tasks page.
 */
import React from 'react';
import {invoke} from '../bridge';
import {openHub,refreshWorkspace} from '../hubStore';
import {notifyError} from '../store';
import {TaskListView, type TaskListProps} from './TaskListView';
export type {TaskListProps} from './TaskListView';

export function TaskList(props: TaskListProps) {
  return <TaskListView {...props} onOpenAgent={props.onOpenAgent ?? (id=>openHub('agent',id))}
    onMove={async (taskId,status)=>{
      try {
        await invoke('paperclip.task.update',{taskId,status});
        await refreshWorkspace();
      } catch(cause) { notifyError(cause); }
    }}/>;
}
