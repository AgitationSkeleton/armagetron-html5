/*

*************************************************************************

ArmageTron -- Just another Tron Lightcycle Game in 3D.
Copyright (C) 2000  Manuel Moos (manuel@moosnet.de)

**************************************************************************

This program is free software; you can redistribute it and/or
modify it under the terms of the GNU General Public License
as published by the Free Software Foundation; either version 2
of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program; if not, write to the Free Software
Foundation, Inc., 59 Temple Place - Suite 330, Boston, MA  02111-1307, USA.
  
***************************************************************************

*/

#include "rFont.h"
#include "rRender.h"
#include "rScreen.h"
#include "rViewport.h"
#include "rConsole.h"
#include "tConfiguration.h"

#ifndef DEDICATED
#include "rGL.h"
#include "rRender.h"
//#include <GL/glu>
#ifdef POWERPAK_DEB
#include "PowerPak/powerdraw.h"
#endif
#endif

#ifdef __EMSCRIPTEN__
// TURNED VIEWPORTS (the web page's touch split screen, "Facing": two players at
// either end of a phone or tablet, player 2's view turned 180 degrees so the
// two face each other). WEB_VIEWPORT_TURN: bit i turns the current
// configuration's viewport i, with everything drawn in it (the 3D view, its
// HUD, its minimap). WEB_VIEWPORT_SWAP: two viewports trade places (stacked:
// player 2 at the top, the far end).
//
// The turn is clip space x and y negated, kept in GL_PROJECTION: while
// sr_viewportTurned the projection carries diag(-1,-1,1,1) on its left. Select
// adds or takes it away as the state changes (S*S = I), and every place that
// loads an identity projection puts it back (sr_TurnProjection). A viewport
// inside a turned one (the HUD's, the minimap's) is mirrored within it first,
// so it lands where the turned picture puts it. ("Inside": its bottom line
// starts in the turned one.)
int sr_webViewportTurn = 0;
int sr_webViewportSwap = 0;
static tConfItem<int> sr_webViewportTurnConf( "WEB_VIEWPORT_TURN", sr_webViewportTurn );
static tConfItem<int> sr_webViewportSwapConf( "WEB_VIEWPORT_SWAP", sr_webViewportSwap );
#endif
bool sr_viewportTurned = false;

#ifndef DEDICATED
// the projection: S * P (S = diag(-1,-1,1,1): rows 0 and 1 negated)
static void sr_FlipProjection()
{
    GLint mode = GL_MODELVIEW;
    glGetIntegerv( GL_MATRIX_MODE, &mode );
    ProjMatrix();
    GLfloat m[16];
    glGetFloatv( GL_PROJECTION_MATRIX, m );
    for ( int c = 0; c < 4; ++c )
    {
        m[4*c] = -m[4*c];
        m[4*c+1] = -m[4*c+1];
    }
    glLoadMatrixf( m );
    if ( mode == GL_MODELVIEW )
        ModelMatrix();
    else if ( mode == GL_TEXTURE )
        TexMatrix();
}

void sr_TurnProjection()
{
    if ( sr_viewportTurned && sr_glOut )
        glScalef( -1, -1, 1 );   // (on an identity projection: S itself)
}

void rViewport::Select(){
    REAL l = left, b = bottom, w = width, h = height;
#ifdef __EMSCRIPTEN__
    bool turned = false;
    if ( sr_webViewportTurn )
    {
        rViewportConfiguration * conf = rViewportConfiguration::CurrentViewportConfiguration();
        REAL const e = 1E-4;
        for ( int i = 0; conf && i < conf->num_viewports && !turned; ++i )
        {
            rViewport const * p = conf->Port( i );
            if ( !p || !( sr_webViewportTurn & ( 1 << i ) ) )
                continue;
            // its bottom line starts in p (the HUD's viewport, CorrectAspectBottom,
            // can be taller than a half-screen p and stick out of its top)
            REAL cx = l + w * .5;
            if ( l >= p->left - e && l < p->left + p->width - e &&
                 b >= p->bottom - e && b < p->bottom + p->height - e &&
                 cx >= p->left && cx <= p->left + p->width )
            {
                turned = true;
                l = 2 * p->left + p->width - l - w;
                b = 2 * p->bottom + p->height - b - h;
            }
        }
    }
    if ( turned != sr_viewportTurned )
    {
        sr_viewportTurned = turned;
        if ( sr_glOut )
            sr_FlipProjection();
    }
#endif
    if (sr_glOut)
        glViewport (GLsizei(sr_screenWidth*l),
                    GLsizei(sr_screenHeight*b),
                    GLsizei(sr_screenWidth*w),
                    GLsizei(sr_screenHeight*h));
}
#endif


REAL rViewport::UpDownFOV(REAL fov){
    REAL ratio=currentScreensetting.aspect*(width*sr_screenWidth)/(height*sr_screenHeight);

    // clamp ratio to 5/3
    REAL maxratio = 5.0/3.0;
    if (ratio > maxratio)
        ratio = maxratio;

    return 360*atan(tan(M_PI*fov/360)/ratio)/M_PI;
}

void rViewport::Perspective(REAL fov,REAL nnear,REAL ffar){
#ifndef DEDICATED
    if (!sr_glOut)
        return;

#if 1
    // Jonathan's improved version (fixed again)

    // the true aspect ratio of the viewport. 16/9, 16/10, 4/3, 5/4 (or halves of that for splitscreen)
    REAL aspectratio = (width * sr_screenWidth * currentScreensetting.aspect)/(height * sr_screenHeight);

    // usually, fov is the horizontal fov. However, for widescreen, we want to expand the
    // horizontal fov without distorting the image in such a way that we don't sacrifice too much of
    // the vertical fov. For non-widescreen, the following number will be 1, for aspect ratios > 1.5 (semi-widescreen),
    // it'll be higher.
    REAL ensureverticalfov = fmax(aspectratio/1.5, 1.0);

    // calculate the horizontal fov. For widescreen, make it extra wide.
    REAL xmul = ensureverticalfov * tan((M_PI / 360.0) * fov);

    // transfer that directly to the vertical fov.
    REAL ymul = xmul/aspectratio;
    ProjMatrix();
    glFrustum(-nnear * xmul, nnear * xmul, -nnear * ymul, nnear * ymul, nnear, ffar);
#endif

#if 0 // Z-Man's old and clumsy version
    REAL ratio=currentScreensetting.aspect*(width*sr_screenWidth)/(height*sr_screenHeight);
    // REAL udfov=360*atan(tan(M_PI*fov/360)/ratio)/M_PI;
    REAL udfov=UpDownFOV(fov);
    glMatrixMode(GL_PROJECTION);
    gluPerspective(
        udfov,
        ratio,
        nnear,
        ffar
    );
#endif

#endif
}

rViewport rViewport::s_viewportFullscreen(0,0,1,1);

rViewport rViewport::s_viewportTop(0,.5,1,.5);
rViewport rViewport::s_viewportBottom(0,0,1,.5);

rViewport rViewport::s_viewportLeft(0,0,.5,1);
rViewport rViewport::s_viewportRight(.5,0,.5,1);

rViewport rViewport::s_viewportTopLeft(0,.5,.5,.5);
rViewport rViewport::s_viewportBottomLeft(0,0,.5,.5);
rViewport rViewport::s_viewportTopRight(.5,.5,.5,.5);
rViewport rViewport::s_viewportBottomRight(.5,0,.5,.5);
rViewport rViewport::s_viewportDemonstation(.55,.05,.4,.4);

int   sr_viewportBelongsToPlayer[MAX_VIEWPORTS],
s_newViewportBelongsToPlayer[MAX_VIEWPORTS];

// ***********************************************************


rViewportConfiguration::rViewportConfiguration(rViewport *first)
        :num_viewports(1){
    viewports[0]=first;
}

rViewportConfiguration::rViewportConfiguration(rViewport *first,
        rViewport *second)
        :num_viewports(2){
    viewports[0]=first;
    viewports[1]=second;
}

rViewportConfiguration::rViewportConfiguration(rViewport *first,
        rViewport *second,
        rViewport *third)
        :num_viewports(3){
    viewports[0]=first;
    viewports[1]=second;
    viewports[2]=third;
}

rViewportConfiguration::rViewportConfiguration(rViewport *first,
        rViewport *second,
        rViewport *third,
        rViewport *forth)
        :num_viewports(4){
    viewports[0]=first;
    viewports[1]=second;
    viewports[2]=third;
    viewports[3]=forth;
}

#ifndef DEDICATED
void rViewportConfiguration::Select(int i){
    if (i>=0 && i <num_viewports)
        Port(i)->Select();
}
#endif

rViewport * rViewportConfiguration::Port(int i){
#ifdef __EMSCRIPTEN__
    if ( sr_webViewportSwap && num_viewports == 2 && i >= 0 && i < 2 )
        return viewports[1 - i];
#endif
    if (i>=0 && i <num_viewports)
        return viewports[i];
    else
        return NULL;
}

static rViewportConfiguration single_vp(&rViewport::s_viewportFullscreen);
static rViewportConfiguration two_vp(&rViewport::s_viewportTop,
                                     &rViewport::s_viewportBottom);
static rViewportConfiguration two_b(&rViewport::s_viewportLeft,
                                    &rViewport::s_viewportRight);
static rViewportConfiguration three_a(&rViewport::s_viewportTop,
                                      &rViewport::s_viewportBottomLeft,
                                      &rViewport::s_viewportBottomRight);
static rViewportConfiguration three_b(&rViewport::s_viewportTopLeft,
                                      &rViewport::s_viewportTopRight,
                                      &rViewport::s_viewportBottom);
static rViewportConfiguration four_vp(&rViewport::s_viewportTopLeft,
                                      &rViewport::s_viewportTopRight,
                                      &rViewport::s_viewportBottomLeft,
                                      &rViewport::s_viewportBottomRight);

rViewportConfiguration *rViewportConfiguration::s_viewportConfigurations[]={
            &single_vp,&two_vp,&two_b,&three_a,&three_b,&four_vp};

char const * rViewportConfiguration::s_viewportConfigurationNames[]=
    {"$viewport_conf_name_0",
     "$viewport_conf_name_1",
     "$viewport_conf_name_2",
     "$viewport_conf_name_3",
     "$viewport_conf_name_4",
     "$viewport_conf_name_5"};

const int  rViewportConfiguration::s_viewportNumConfigurations=6;



// *******************************************************
//   Player menu
// *******************************************************

static int conf_num=0;
int rViewportConfiguration::next_conf_num=0;

static tConfItem<int> confn("VIEWPORT_CONF",
                            rViewportConfiguration::next_conf_num);

rViewportConfiguration *rViewportConfiguration::CurrentViewportConfiguration(){
    if (conf_num<0) conf_num=0;
    if (conf_num>=s_viewportNumConfigurations)
        conf_num=s_viewportNumConfigurations-1;

    return s_viewportConfigurations[conf_num];
}

#ifndef DEDICATED
void rViewportConfiguration::DemonstrateViewport(tString *titles){
    if (!sr_glOut)
        return;

    for(int i=s_viewportConfigurations[next_conf_num]->num_viewports-1;i>=0;i--){
        rViewport sub(rViewport::s_viewportDemonstation,*(s_viewportConfigurations[next_conf_num]->Port(i)));
        sub.Select();

        RenderEnd();

        glDisable(GL_TEXTURE_2D);
        glDisable(GL_DEPTH_TEST);

        glColor3f(.1,.1,.4);
        glRectf(-.9,-.9,.9,.9);

        glColor3f(.6,.6,.6);
        BeginLineLoop();
        glVertex2f(-1,-1);
        glVertex2f(-1,1);
        glVertex2f(1,1);
        glVertex2f(1,-1);
        // Close the loop HERE, before the colour changes. Emscripten's GL
        // emulation derives ONE interleaved vertex format for a whole
        // glBegin/glEnd block, so a glColor* issued while the block is still
        // open stops being state and becomes a per-vertex attribute: four
        // glVertex2f at 4 slots each plus one colour slot is 17 slots against
        // a {VERTEX 16 + COLOR 4} = 20-byte stride, and glEnd's
        // `numVertices` assertion (4*17/20 = 3.4) aborts the page. Real
        // OpenGL is happy to take a colour once per loop, which is why this
        // stood unnoticed until the browser port.
        //
        // Nothing here flushed it either: the glColor3f below is followed by
        // DisplayText, whose own RenderEnd is what reached glEnd with the
        // ragged batch. With RenderEnd() called first the colour is plain
        // state again, costs no slots, and DisplayText gets a clean batch of
        // its own.
        //
        // Reachable, not theoretical: this function is called from
        // ArmageTron_viewport_menuitem::RenderBackground and
        // ArmageTronPlayer_to_viewport_menuitem::RenderBackground
        // (src/tron/gMenus.cpp), and uMenu::OnEnter calls RenderBackground on
        // the *selected* item, so merely highlighting "Viewports:" in the
        // Player Setup menu used to kill the tab.
        //
        // docs/porting/browser-runtime-notes.md section 10 is the full rule;
        // do not add a Begin*() call site near this one without reading it.
        RenderEnd();

        glColor3f(1,1,1);
        DisplayText(0,0,.15,.5,titles[i]);
    }

    rViewport::s_viewportFullscreen.Select();
}
#endif


rViewport * rViewportConfiguration::CurrentViewport(int i){
    return CurrentViewportConfiguration()->Port(i);
}

void rViewportConfiguration::UpdateConf(){
    conf_num = next_conf_num;
}


static int vpb_dir[MAX_VIEWPORTS];

void rViewport::CorrectViewport(int i, int MAX_PLAYERS){
    if (vpb_dir[i]!=1 && vpb_dir[i]!=-1)
        vpb_dir[i]=1;

    int starta=rViewportConfiguration::s_viewportConfigurations[rViewportConfiguration::next_conf_num]->num_viewports-1;
    int startb=rViewportConfiguration::s_viewportConfigurations[     conf_num]->num_viewports-1;
    if (starta>startb)
        startb=starta;
    
    s_newViewportBelongsToPlayer[i]+=MAX_PLAYERS-vpb_dir[i];
    s_newViewportBelongsToPlayer[i]%=MAX_PLAYERS;

    int oldValue = s_newViewportBelongsToPlayer[i];

    bool again;
    bool expectChange = false;
    do{
        // rotate player assignemnt
        s_newViewportBelongsToPlayer[i]+=MAX_PLAYERS+vpb_dir[i];
        s_newViewportBelongsToPlayer[i]%=MAX_PLAYERS;

        // check for conflicts
        again=false;
        for(int j=starta;j>=0;j--)
            if (i!=j && s_newViewportBelongsToPlayer[i]
                    ==s_newViewportBelongsToPlayer[j])
            {
                again=true;
                expectChange=true;
            }
    } while(again);

    if ( oldValue == s_newViewportBelongsToPlayer[i] && expectChange )
    {
        // no change? swap players.
        s_newViewportBelongsToPlayer[i]+=MAX_PLAYERS+vpb_dir[i];
        s_newViewportBelongsToPlayer[i]%=MAX_PLAYERS;

        for(int j=starta;j>=0;j--)
            if (i!=j && s_newViewportBelongsToPlayer[i]
                    ==s_newViewportBelongsToPlayer[j])
            {
                s_newViewportBelongsToPlayer[j] = oldValue;
            }
    }
}

void rViewport::CorrectViewports(int MAX_PLAYERS){
    for (int i=rViewportConfiguration::s_viewportConfigurations[conf_num]->num_viewports-1;i>=0;i--)
        CorrectViewport(i, MAX_PLAYERS);
}


void rViewport::Update(int MAX_PLAYERS){
    rViewportConfiguration::UpdateConf();
    CorrectViewports(MAX_PLAYERS);

    int i;
    for(i=MAX_VIEWPORTS-1;i>=0;i--)
        sr_viewportBelongsToPlayer[i]=s_newViewportBelongsToPlayer[i];
}

void rViewport::SetDirectionOfCorrection(int vp, int dir){
    vpb_dir[vp] = dir;
}


static REAL sr_HUDMaxWidth{1.333333};
static tConfItem<REAL> sr_HUDAspectModeConf("HUD_MAX_WIDTH", sr_HUDMaxWidth);

// *******************************************************************************************
// *
// *	CorrectAspectBottom
// *
// *******************************************************************************************
//!
//!		@return
//!
// *******************************************************************************************

rViewport rViewport::CorrectAspectBottom( void ) const
{
    rViewport ret( *this );

    if(sr_HUDMaxWidth <= 0)
    {
        ret.height = width * 4.0 / 3.0;
        return ret;
    }

    // start with giving it the correct aspect ratio
    REAL aspect = 4.0 / 3.0 /  rTextField::AspectWidthMultiplier();
    ret.height = width * aspect;

    REAL const max_aspect = sr_HUDMaxWidth * std::max(height/width, 1.0f);

    if(max_aspect < aspect)
    {
        // clamp the width down, keep viewport centered
        ret.height = width * max_aspect;
        REAL clampedWidth = ret.height/aspect;
        ret.left = ret.left + (ret.width - clampedWidth)*.5f;
        ret.width = clampedWidth;
    }

    return ret;
}


