// desk simulation of the abstract model in design/04 (not a proof)
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
static uint64_t s=1234567891011ULL;
static double U(){s^=s<<13;s^=s>>7;s^=s<<17;return (s>>11)*(1.0/9007199254740992.0);}
typedef struct{int R,F,D,naive;double vm;} Pol;
typedef struct{int k,h[4],sc,col;} G;
enum{SHIB,YUBI,NAKA,ANY};
static int PT[5]={0,0,2,5,9};
static int BONUS=2,CAP=0,BK=0,LL=12; static int HANDMAX=4;
static double PHYS[5]={0,0,0.05,0.12,0.25};
static long tot_pts,att_pts,tot_col,tot_games,tot_gp;
static int ncards(G*g){return g->h[0]+g->h[1]+g->h[2]+g->h[3];}
static void draw(G*g){if(ncards(g)<HANDMAX)g->h[(int)(U()*4)]++;}
static void play(int n,Pol*P,double*win){
  int L=n==2?LL:n==3?9:8; G g[4];memset(g,0,sizeof g);
  for(int i=0;i<n;i++)for(int j=0;j<3;j++)draw(&g[i]);
  int order[4]={0,1,2,3},first[4]={0,1,2,3},last=-1,hard=0,card=-1,sender=-1;
  for(int l=0;l<L;l++){
    if(n>2){for(int i=n-1;i>0;i--){int j=(int)(U()*(i+1)),t=order[i];order[i]=order[j];order[j]=t;}
      if(order[0]==last){int t=order[0];order[0]=order[1];order[1]=t;}}
    if(l==0)for(int i=0;i<n;i++)first[i]=order[i];
    for(int t=0;t<n;t++){
      int a=order[t];G*x=&g[a];Pol*p=&P[a];last=a;
      // release
      int rel=0;
      if(x->k>=4)rel=1; else if(x->k>=2){
        if(p->naive)rel=U()<0.5;
        else if(p->R==0)rel=1; else if(p->R==1)rel=x->k>=3; else if(p->R==2)rel=0;
        else rel=x->k>=3||card>=0||hard;}
      if(rel){x->sc+=PT[x->k];tot_pts+=PT[x->k];x->k=0;}
      int shib=card==SHIB,yubi=card==YUBI,got=card;
      int h=hard,anyu=0,used=0;
      int canN=h&&x->h[NAKA]>0, canA=x->k>=1&&x->h[ANY]>0;
      if(p->naive){ if(canN&&U()<0.5){h=0;x->h[NAKA]--;used=1;} if(!used&&canA&&U()<0.5){anyu=1;x->h[ANY]--;} }
      else { if(canN){h=0;x->h[NAKA]--;used=1;}
             else if(canA&&(p->D==0||x->k>=2)){anyu=1;x->h[ANY]--;} }
      int f=x->k+1; double ph=PHYS[f]+((yubi&&f>=2)?0.08:0); if(anyu)ph*=0.5;
      double wf=((h?0.25:0.05)+(shib?0.10:0))*p->vm;
      int fail=U()<ph || U()<wf;
      if(fail){int B=BK?(f<2?2:f):BONUS; x->k=0;x->col++;if(sender>=0){g[sender].sc+=B;tot_pts+=B;att_pts+=B;}
        sender=-1;card=-1;hard=0;}
      else{x->k++;sender=a; if(CAP&&got>=0&&ncards(x)<HANDMAX)x->h[got]++;
        double th=p->naive?0.25:0.5; hard=U()<th; card=-1;
        int natt=x->h[SHIB]+x->h[YUBI], nall=ncards(x);
        int put=0;
        if(p->naive) put=(nall>0&&U()<0.5)?2:0;
        else if(p->F==1) put=natt>0?1:0; else if(p->F==2) put=nall>0?2:0;
        if(put){int c;
          if(put==1){c=(U()*natt<x->h[SHIB])?SHIB:YUBI;}
          else{int r=(int)(U()*nall);c=0;while(r>=x->h[c]){r-=x->h[c];c++;}
               if(!p->naive&&natt>0){c=(U()*natt<x->h[SHIB])?SHIB:YUBI;}}
          x->h[c]--;card=c;}
      }
      draw(x);
      if(l==L-1){x->sc+=PT[x->k];tot_pts+=PT[x->k];x->k=0;}
    }
  }
  // winner: score, then fewer collapses, else split
  int best=-1000000,m=0,w[4];
  for(int i=0;i<n;i++){int v=g[i].sc*1000-g[i].col;if(v>best){best=v;m=0;}if(v==best)w[m++]=i;tot_col+=g[i].col;}
  for(int i=0;i<m;i++)for(int pos=0;pos<n;pos++)if(first[pos]==w[i])win[pos]+=1.0/m;
  tot_games++;tot_gp+=n;
}
// run: seat shuffling optional; returns win rate of policy 0
static double match(int n,Pol*base,int games){
  double sum=0;
  for(int it=0;it<games;it++){
    Pol P[4];int perm[4]={0,1,2,3};
    for(int i=n-1;i>0;i--){int j=(int)(U()*(i+1)),t=perm[i];perm[i]=perm[j];perm[j]=t;}
    for(int i=0;i<n;i++)P[i]=base[perm[i]];
    double win[4]={0};
    // play() reports by lap-1 position; map back to seat
    int L0=n==2; (void)L0;
    uint64_t save=s; play(n,P,win);
    // recover which seat was at each lap-1 position by replaying the first shuffle
    int order[4]={0,1,2,3};
    if(n>2){uint64_t cur=s;s=save;for(int i=0;i<n;i++)for(int j=0;j<3;j++)U();
      for(int i=n-1;i>0;i--){int j=(int)(U()*(i+1)),t=order[i];order[i]=order[j];order[j]=t;}s=cur;}
    for(int pos=0;pos<n;pos++)if(perm[order[pos]]==0)sum+=win[pos];
  }
  return sum/games;
}
static const char*RN[]={"R2","R3","R4","RA"};
int main(int argc,char**argv){if(argc>1){CAP=atoi(argv[1]);BK=atoi(argv[2]);LL=atoi(argv[3]);HANDMAX=atoi(argv[4]);}
  double avg[24]={0};static double M[24][24];
  Pol P24[24];for(int i=0;i<24;i++){P24[i]=(Pol){i/6,(i/2)%3,i%2,0,1.0};}
  for(int i=0;i<24;i++)for(int j=0;j<24;j++){Pol b[2]={P24[i],P24[j]};M[i][j]=match(2,b,100000);avg[i]+=M[i][j]/24;}
  int e=0;for(int i=1;i<24;i++)if(avg[i]>avg[e])e=i;
  printf("policies by average (top 8):\n");int used[24]={0};
  for(int r=0;r<8;r++){int b=-1;for(int i=0;i<24;i++)if(!used[i]&&(b<0||avg[i]>avg[b]))b=i;used[b]=1;
    printf("  %s F%d D%d avg=%.3f\n",RN[P24[b].R],P24[b].F,P24[b].D+1,avg[b]);}
  int dom=0;for(int i=0;i<24;i++){double worst=0;for(int j=0;j<24;j++){double mx=0;for(int k=0;k<24;k++)if(M[k][j]>mx)mx=M[k][j];if(mx-M[i][j]>worst)worst=mx-M[i][j];}
    if(worst<=0.005)dom++; if(i==e)printf("C3a expert max shortfall=%.3f\n",worst);}
  printf("C3a dominant policies=%d\n",dom);
  Pol E=P24[e],N={0,0,0,1,1.0};
  for(int n=2;n<=4;n++){
    Pol same[4]={E,E,E,E};double win[4]={0};tot_pts=att_pts=tot_col=tot_games=tot_gp=0;int G_=400000;
    for(int i=0;i<G_;i++)play(n,same,win);
    double mn=1,mx=0;printf("n=%d seat:",n);for(int i=0;i<n;i++){double v=win[i]/G_;printf(" %.3f",v);if(v<mn)mn=v;if(v>mx)mx=v;}
    printf(" spread=%.1fpt collapses=%.2f attack=%.1f%%\n",(mx-mn)*100,(double)tot_col/tot_gp,100.0*att_pts/tot_pts);
    Pol mix[4]={E,N,N,N};printf("  expert vs naive=%.3f\n",match(n,mix,400000));
    Pol nv[4]={N,N,N,N};tot_pts=att_pts=tot_col=tot_games=tot_gp=0;double w2[4]={0};for(int i=0;i<200000;i++)play(n,nv,w2);
    printf("  naive table: collapses=%.2f attack=%.1f%%\n",(double)tot_col/tot_gp,100.0*att_pts/tot_pts);
  }
  Pol a=E,b=E;a.vm=0.5;b.vm=2.0;Pol v[2]={a,b};printf("C4c strong=%.3f\n",match(2,v,400000));
}
