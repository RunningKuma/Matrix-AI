import { Component, inject, signal, WritableSignal, OnDestroy } from "@angular/core";
import { NzSplitterModule } from "ng-zorro-antd/splitter";
import { AiGenStreamState, CourseInfoTabComponent } from "./components/course-info-tab.component";
import { Analysis, AssignData, CodeFileInfo, Submit } from "../../api/type/assigment";
import { CodeEditorComponent } from "./components/code-editor.component";
import { AssignId, CourseId } from "../../api/type/general";
import { AssignService } from "../../services/assign/assign.service";
import { Subscription } from "rxjs";
import { ActivatedRoute } from "@angular/router";
import { NotificationService } from "../../services/notification/notification.service";

@Component({
  selector: "app-assignment",
  imports: [NzSplitterModule, CourseInfoTabComponent, CodeEditorComponent],
  standalone: true,
  template: `
  <div class="assignment-con">
    <nz-splitter>
      <nz-splitter-panel nzMin="100px" nzDefaultSize="30%" [nzCollapsible]="true">
  <course-info-tab [assignData]="assignData()" [analysis]="analysis()" [handleAnalysisRegen]="handleAnalysisRegen" [onAnalysisAiGenRequest]="loadAnalysisAiGen" [selectedTabIndex]="selectedTabIndex" [streamState]="aiGenStreamState()" />
      </nz-splitter-panel>
      <nz-splitter-panel nzMin="200px" nzDefaultSize="70%" [nzCollapsible]="true">
        <code-editor [codeFile]="codeFile()" [onSubmitRequest]="onSubmitRequest"/>
      </nz-splitter-panel>
    </nz-splitter>
  </div>
  `,
  styles: [`
  .assignment-con{
    width: 100%;
    height: calc(100vh - var(--size-top-bar) - 20px);
    display: flex;

    ::ng-deep .ant-splitter-panel{
      padding: 10px;
    }
  }
  `]
})


export class AssignmentComponent implements OnDestroy {
  private _emptyCodeFile = { fileName: '', content: '' }
  notify = inject(NotificationService)

  private route: ActivatedRoute = inject(ActivatedRoute);
  private assignService = inject(AssignService);

  courseId: CourseId | undefined;
  assignId: AssignId | undefined;

  // 直接存放数据对象而不是 Observable，便于模板使用
  assignData = signal<AssignData | undefined>(undefined);
  analysis = signal<Analysis | undefined>(undefined);
  codeFile: WritableSignal<CodeFileInfo> = signal(this._emptyCodeFile);
  aiGenStreamState = signal<AiGenStreamState | null>(null);

  selectedTabIndex = signal(0);

  private subs: Subscription[] = [];
  private aiGenStreamSub?: Subscription;

  private createInitialStreamState(): AiGenStreamState {
    return {
      stage: 'preparing',
      statusMessage: 'AI 正在准备分析...',
      codeAnalysisText: '',
      learningSuggestionsText: ''
    };
  }

  constructor() {
    // 监听路由参数变化后再加载数据，避免构造期 ID 为空
    const sub = this.route.paramMap.subscribe(params => {
      this.courseId = params.get('courseId') as CourseId;
      this.assignId = params.get('assignId') as AssignId;
      this.loadAssign();
      if (this.assignData()?.ddl && this.assignData()?.ddl! > new Date()) {
        return;
      }
      this.loadAnalysisBasic();
      // this.loadAnalysisAiGen();
    });
    this.subs.push(sub);
  }

  loadAssign() {
    if (!this.courseId || !this.assignId) return;
    const sub = this.assignService.getAssignData$(this.courseId, this.assignId).subscribe(data => {
      this.assignData.set(data);
      // 初始代码：优先提交代码->原始代码->空
      const codeFile = data?.submit?.submitCode?.[0]
        ?? data?.assignOriginalCode?.[0]
        ?? this._emptyCodeFile;
      this.codeFile.set(codeFile);
    });
    this.subs.push(sub);
  }

  // @todo az 所以现在不提交也能通过控制台看到预分析内容的()
  loadAnalysisBasic = (reGen: boolean = false) => {
    if (!this.courseId || !this.assignId) return;
    const sub = this.assignService.getAnalysisBasic$(this.courseId, this.assignId, reGen).subscribe(data => {
      // 修复: 初次加载 analysis 为空时展开 undefined 会抛错
      const prev = this.analysis();
      this.analysis.set({
        basic: { ...(prev?.basic || {}), ...data },
        aiGen: prev?.aiGen
      });
    });
    this.subs.push(sub);
  }

  handleAnalysisRegen = () => {
    this.loadAnalysisBasic(true);
    // if (this.analysis()?.aiGen)
    //   this.loadAnalysisAiGen(true);
    this.notify.info("已经请求重新分析，预计要 1~2 分钟，请耐心等待")
  }

  loadAnalysisAiGen = (notify: boolean = false) => {
    if (!this.courseId || !this.assignId) return;
    if (this.assignData()?.ddl && this.assignData()?.ddl! > new Date()) {
      if (notify)
        this.notify.error("截止后才能查看提交分析哦", "生成禁止")
      return;
    }

    if (notify) {
      this.notify.info("已经请求生成分析，预计要 1~2 分钟，请耐心等待")
    }

    this.selectedTabIndex.set(2);

    const prevAnalysis = this.analysis();
    this.analysis.set({
      basic: prevAnalysis?.basic ?? {},
      aiGen: undefined
    });
    this.aiGenStreamState.set(this.createInitialStreamState());

    if (this.aiGenStreamSub) {
      this.aiGenStreamSub.unsubscribe();
    }

    const streamSub = this.assignService.streamAnalysisAiGen$(this.courseId, this.assignId).subscribe({
      next: event => {
        switch (event.type) {
          case 'status':
            this.aiGenStreamState.update(state => {
              if (!state) return state;
              const nextStage: AiGenStreamState['stage'] = event.stage;
              return {
                ...state,
                stage: nextStage,
                statusMessage: event.message
              };
            });
            break;
          case 'chunk':
            this.aiGenStreamState.update(state => {
              if (!state) return state;
              if (event.stage === 'codeAnalysis') {
                return {
                  ...state,
                  stage: 'codeAnalysis',
                  codeAnalysisText: state.codeAnalysisText + event.delta
                };
              }
              return {
                ...state,
                stage: 'learningSuggestions',
                learningSuggestionsText: state.learningSuggestionsText + event.delta
              };
            });
            break;
          case 'stage-complete':
            this.aiGenStreamState.update(state => {
              if (!state) return state;
              const stage = event.stage === 'codeAnalysis' ? 'learningSuggestions' : 'finalizing';
              const statusMessage = stage === 'learningSuggestions'
                ? '代码分析完成，正在生成学习建议...'
                : '学习建议完成，正在整理结果...';
              return {
                ...state,
                stage,
                statusMessage
              };
            });
            break;
          case 'error':
            this.aiGenStreamState.update(state => {
              const base: AiGenStreamState = state ?? {
                stage: 'error',
                statusMessage: event.message,
                codeAnalysisText: '',
                learningSuggestionsText: '',
                hasError: true
              };
              return {
                ...base,
                stage: 'error',
                statusMessage: event.message,
                hasError: true
              };
            });
            this.notify.error(event.message || 'AI 分析时发生错误');
            this.aiGenStreamSub = undefined;
            break;
          case 'complete':
            {
              const prev = this.analysis();
              this.analysis.set({
                basic: prev?.basic ?? {},
                aiGen: event.analysis
              });
              this.aiGenStreamState.set(null);
              this.notify.success('AI 分析生成完成！');
              this.aiGenStreamSub = undefined;
            }
            break;
        }
      },
      error: () => {
        this.aiGenStreamState.set({
          stage: 'error',
          statusMessage: 'AI 分析流式连接中断，请稍后重试。',
          codeAnalysisText: '',
          learningSuggestionsText: '',
          hasError: true
        });
        this.notify.error('AI 分析流式连接中断，请稍后重试。');
        this.aiGenStreamSub = undefined;
      }
    });

    this.aiGenStreamSub = streamSub;
    this.subs.push(streamSub);
  }

  // ngOnInit(): void {
  //   var _codeFileChangeIndex: number = 0;
  //   var _codeFileChangeArr = [
  //     { fileName: 'main.cpp', content: '0' },
  //     { fileName: 'main.cpp', content: '1' },
  //     { fileName: 'main.cpp', content: '2' },
  //     { fileName: 'main.cpp', content: '3' }
  //   ];
  //   setInterval(() => {
  //     this.codeFile.set(_codeFileChangeArr[(_codeFileChangeIndex++) % _codeFileChangeArr.length]);
  //   }, 1000)
  // }

  ngOnDestroy() {
    this.subs.forEach(s => s.unsubscribe());
  }

  //! 注意闭包！否则传入后 this 指向不正确！
  onSubmitRequest = () => {
    // debugger
    if (this.assignData()?.ddl && this.assignData()?.ddl! < new Date()) {
      this.notify.error("已经过了截止时间了呢", "提交禁止")
      return;
    }
    if (!this.codeFile().fileName || !this.codeFile().content) {
      this.notify.error("不能提交空代码！", "提交禁止")
      // return;
    }
    if (!this.courseId || !this.assignId) {
      return;
    }
    this.assignService.submitRequest$(this.courseId, this.assignId, this.codeFile()).subscribe(response => {
      if (!response) return;
      this.assignData.update(ad => ({
        ...ad!,
        submit: response as Submit
      }));
      this.analysis.set({
        ...this.analysis()!,
        aiGen: undefined
      })
      this.selectedTabIndex.set(1);
      this.notify.success("提交成功！")
    });
  }
}
